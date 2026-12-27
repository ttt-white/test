package main

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

type memoryKeys map[string]string

func (s memoryKeys) Get(k string) ([]byte, error) {
	v, ok := s[k]
	if !ok {
		return nil, mygo.ErrSecretNotFound
	}
	return []byte(v), nil
}
func (s memoryKeys) Set(k string, v []byte, _ ...mygo.SecretOptions) error {
	s[k] = string(v)
	return nil
}
func (s memoryKeys) Delete(k string) error { delete(s, k); return nil }

func newTestApp(t *testing.T) *Workbench {
	t.Helper()
	w, err := newWorkbench(projectRoot(), t.TempDir(), memoryKeys{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(w.shutdown)
	return w
}

// Let launch checks reach the request and preview logic even on Windows,
// where the development runner probes Playwright before accepting a batch.
// The stub CLI exits without opening a browser or visiting a test URL.
func newTestAppWithStubRunner(t *testing.T) *Workbench {
	t.Helper()
	w := newTestApp(t)
	w.root = t.TempDir()
	putSource(t, w.root, "node_modules/playwright/package.json", fmt.Sprintf(`{"version":%q}`, verified.Playwright))
	putSource(t, w.root, "node_modules/playwright/cli.js", "process.exit(1)")
	putSource(t, w.root, "e2e/runtime-check.mjs", `console.log('{"chromium-headless-shell":{"ready":true},"ffmpeg":{"ready":true}}')`)
	return w
}

func TestCases(t *testing.T) {
	w := newTestApp(t)
	cases := w.Library().Cases
	if len(cases) != 5 {
		t.Fatal(cases)
	}
	c := cases[0]
	c.ID = ""
	c.Name = " 新建 "
	c, err := w.SaveCase(c)
	if err != nil || c.Name != "新建" || c.ID == "" {
		t.Fatal(c, err)
	}
	c.Name = "编辑"
	if _, err = w.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	w2, err := newWorkbench(w.root, w.home, w.store)
	if err != nil || w2.Library().Cases[0] != c {
		t.Fatal(err)
	}
	if err = w.DeleteCase(c.ID); err != nil || len(w.Library().Cases) != 5 {
		t.Fatal(err)
	}
	for _, s := range []string{"javascript:alert(1)", "file:///etc", "https://user:pass@localhost", "data:text/plain,x"} {
		c.URL = s
		if c.validate() == nil {
			t.Fatalf("accepted %s", s)
		}
	}
	if _, err := w.artifact("../outside", "report", 0); err == nil {
		t.Fatal("invalid path")
	}
}

const demoKey = "sk-IntegrationTestTokenNotReal012345"

func TestCommandEnvironment(t *testing.T) {
	w := newTestApp(t)
	t.Setenv("MIDSCENE_MODEL_NAME", "deepseek-flash")
	t.Setenv("MIDSCENE_MODEL_BASE_URL", "http://127.0.0.1:1234/v1")
	t.Setenv("MIDSCENE_MODEL_FAMILY", "deepseek")
	t.Setenv("MIDSCENE_MODEL_PROTOCOL", chat)
	t.Setenv("MIDSCENE_MODEL_API_KEY", demoKey)
	t.Setenv(planningKey, "31")
	overrides := cliOverrides()
	overrides["MIDSCENE_MODEL_NAME"] = "other"
	overrides["MIDSCENE_MODEL_BASE_URL"] = "http://127.0.0.1:1235/v1"
	overrides["NODE_OPTIONS"] = "invalid"
	if c, err := w.envConnection(overrides); err != nil || c.Name != "other" || c.BaseURL != overrides["MIDSCENE_MODEL_BASE_URL"] || c.Key != demoKey {
		t.Fatal("missing command-specific settings", err)
	}
	overrides["MIDSCENE_MODEL_API_KEY"] = ""
	if _, err := w.envConnection(overrides); err == nil {
		t.Fatal("empty key inherited from service")
	}
	if c, err := w.envConnection(nil); err != nil || c.Name != "deepseek-flash" || c.Key != demoKey {
		t.Fatal("command changed service environment", err)
	}
	clean := cliEnvironment{}.apply([]string{"A=x", "MIDSCENE_MODEL_API_KEY=" + demoKey, planningKey + "=11"})
	if len(clean) != 1 || clean[0] != "A=x" {
		t.Fatal("service inherited a transient CLI override")
	}
}

func mockProvider(base string) Provider {
	return Provider{Name: "本地测试", BaseURL: base, Protocol: chat, Models: []Model{{ID: "deepseek-flash", Family: "deepseek"}, {ID: "other", Family: "gpt-5"}}}
}
func TestProviders(t *testing.T) {
	w := newTestApp(t)
	p := mockProvider("https://example.com/v1/")
	p, err := w.SaveProvider(p, demoKey)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.SelectModel("other"); err != nil {
		t.Fatal(err)
	}
	reloaded, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	c, err := reloaded.resolve(reloaded.Library().Selected)
	if err != nil || c.Key != demoKey || c.Name != "other" {
		t.Fatal("credential or selection not persisted")
	}
	checkSecret(t, w.home)
	p.BaseURL = "https://elsewhere.invalid"
	if _, err = w.SaveProvider(p, ""); err == nil {
		t.Fatal("reused key on new host")
	}
	if _, err = w.connect(p, "", p.Models[0]); err == nil {
		t.Fatal("old key must be bound to the saved endpoint")
	}
	if _, err = w.SaveProvider(p, "another-key"); err != nil {
		t.Fatal(err)
	}
	if err = w.DeleteProvider(p.ID); err != nil || w.Library().Selected != "env" || len(w.store.(memoryKeys)) != 0 {
		t.Fatal(err)
	}
	p.Protocol = responses
	p.ID = ""
	if _, err = w.SaveProvider(p, "other"); err == nil {
		t.Fatal("Responses cannot use DeepSeek")
	}
}
func checkSecret(t *testing.T, root string) {
	t.Helper()
	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(path)
		if bytes.Contains(b, []byte(demoKey)) {
			t.Errorf("found private API key in %s", path)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}
func TestModelAPIs(t *testing.T) {
	w := newTestApp(t)
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+demoKey {
			rw.WriteHeader(401)
			return
		}
		switch r.URL.Path {
		case "/v1/models":
			fmt.Fprint(rw, `{"data":[{"id":"model-a"},{"id":"model-a"},{"id":"model-b"}]}`)
		case "/v1/chat/completions":
			fmt.Fprint(rw, `{"choices":[{"message":{"content":"OK"}}]}`)
		case "/v1/responses":
			fmt.Fprint(rw, `{"output":[{"type":"message"}]}`)
		default:
			rw.WriteHeader(404)
		}
	}))
	defer server.Close()
	p := mockProvider(server.URL + "/v1")
	ids, err := w.FetchModels(t.Context(), p, demoKey)
	if err != nil || len(ids) != 2 {
		t.Fatal(ids, err)
	}
	checks, err := w.DetectProtocol(t.Context(), p, demoKey, "other")
	if err != nil || len(checks) != 2 || !checks[0].Passed || !checks[1].Passed {
		t.Fatal(checks, err)
	}
	if _, err := w.FetchModels(t.Context(), p, "wrong"); err == nil || !strings.Contains(err.Error(), "401") {
		t.Fatal("bad auth")
	}
}
