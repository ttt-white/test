package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const fakeUser = "synthetic-workbench-user"
const fakePass = " local-test-only-7汉字! "

func changeFor(url string) LoginChange {
	return LoginChange{Target: url, Username: fakeUser, Password: fakePass}
}

func assertNoLogin(t *testing.T, w *Workbench) {
	t.Helper()
	b, _ := json.Marshal(w.Library())
	check := func(name string, b []byte) {
		if bytes.Contains(b, []byte(fakeUser)) || bytes.Contains(b, []byte(strings.TrimSpace(fakePass))) {
			t.Errorf("private value in %s", name)
		}
	}
	check("library", b)
	err := filepath.WalkDir(w.home, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := os.ReadFile(path)
		if err == nil {
			check(filepath.Base(path), data)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}
func TestLoginPersistence(t *testing.T) {
	w := newTestApp(t)
	c := w.Library().Cases[0]
	keys := w.store.(memoryKeys)
	change := changeFor(c.URL)
	if _, err := w.SaveCaseWithLogin(c, LoginChange{Target: c.URL, Username: fakeUser}); err == nil {
		t.Fatal("incomplete login")
	}
	saved, err := w.SaveCaseWithLogin(c, change)
	if err != nil || !saved.HasLogin || len(keys) != 1 {
		t.Fatal("save login", err)
	}
	w, err = newWorkbench(w.root, w.home, keys)
	if err != nil {
		t.Fatal(err)
	}
	if !w.Library().Cases[0].HasLogin {
		t.Fatal("lost saved flag")
	}
	copied := saved
	copied.ID = ""
	if dup, err := w.SaveCase(copied); err != nil || dup.HasLogin {
		t.Fatal("copy inherited secret", err)
	}
	saved.URL = "https://DEMO.playwright.dev:443/login"
	saved.HasLogin = false
	if saved, err = w.SaveCase(saved); err != nil || !saved.HasLogin {
		t.Fatal("lost same site secret", err)
	}
	before := keys[w.loginKey(saved)]
	origPath := w.path()
	if err = os.Rename(origPath, origPath+".old"); err != nil {
		t.Fatal(err)
	}
	if err = os.Mkdir(origPath, 0700); err != nil {
		t.Fatal(err)
	}
	change.Password = "replacement-test-value"
	if _, err = w.SaveCaseWithLogin(saved, change); err == nil || keys[w.loginKey(saved)] != before {
		t.Fatal("missing key rollback")
	}
	if err = os.Remove(origPath); err != nil {
		t.Fatal(err)
	}
	saved.Mode = "yaml"
	saved.YAML = "web: {url: 'https://other.invalid/login'}\ntasks: [{flow: [{sleep: 5}]}]"
	if _, err = w.SaveCase(saved); !errors.Is(err, errSiteChanged) {
		t.Fatal("allowed YAML origin change", err)
	}
	if _, err = w.SaveCaseWithLogin(saved, change); !errors.Is(err, errSiteChanged) {
		t.Fatal("allowed stale change", err)
	}
	change.Target = "https://other.invalid"
	saved, err = w.SaveCaseWithLogin(saved, change)
	if err != nil || len(keys) != 1 || keys[w.loginKey(saved)] == before {
		t.Fatal("replacement", err)
	}
	assertNoLogin(t, w)
	saved, err = w.SaveCaseWithLogin(saved, LoginChange{Remove: true})
	if err != nil || saved.HasLogin || len(keys) != 0 {
		t.Fatal("remove", err)
	}
	if _, err = w.SaveCaseWithLogin(saved, change); err != nil {
		t.Fatal(err)
	}
	if err = w.DeleteCase(saved.ID); err != nil || len(keys) != 0 {
		t.Fatal("delete", err)
	}
}

// Simulate the system waiting for authorization on a single keychain item.
type pendingKeys struct {
	memoryKeys
	pending            string
	requested, release chan struct{}
}

func (k *pendingKeys) Get(key string) ([]byte, error) {
	if key == k.pending {
		close(k.requested)
		<-k.release
	}
	return k.memoryKeys.Get(key)
}

func TestLoginPipeCancellation(t *testing.T) {
	w := newTestApp(t)
	cases := w.Library().Cases[:2]
	for i, c := range cases {
		saved, err := w.SaveCaseWithLogin(c, changeFor(c.URL))
		if err != nil {
			t.Fatal(err)
		}
		cases[i] = saved
	}
	keys := &pendingKeys{w.store.(memoryKeys), w.loginKey(cases[0]), make(chan struct{}), make(chan struct{})}
	w.store = keys
	defer close(keys.release)
	pipe, err := w.openLoginPipe(cases)
	if err != nil {
		t.Fatal(err)
	}
	closed := make(chan struct{})
	defer func() {
		select {
		case <-closed:
		default:
			_ = pipe.socket.Close()
			_ = os.RemoveAll(filepath.Dir(pipe.path))
		}
	}()
	request := func(i int, url string) net.Conn {
		t.Helper()
		conn, err := net.DialTimeout("unix", pipe.path, time.Second)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
		if err := json.NewEncoder(conn).Encode(map[string]any{"index": i, "id": cases[i].ID, "url": url}); err != nil {
			t.Fatal(err)
		}
		return conn
	}
	denied := func(conn net.Conn) {
		t.Helper()
		if b, err := io.ReadAll(conn); err != nil || len(b) != 0 {
			t.Fatal("expected a closed connection with no data", err)
		}
	}
	pending := request(0, cases[0].URL)
	select {
	case <-keys.requested:
	case <-time.After(2 * time.Second):
		t.Fatal("first lookup did not start")
	}
	denied(request(0, cases[0].URL))
	denied(request(1, "https://other.invalid"))
	var login siteLogin
	if err := json.NewDecoder(request(1, cases[1].URL)).Decode(&login); err != nil || login.Username != fakeUser || login.Password != fakePass {
		t.Fatal("second lookup blocked or incorrect", err)
	}
	denied(request(1, cases[1].URL))
	if pipe.redact(1, fakeUser+"/"+fakePass) != "[已隐藏]/[已隐藏]" {
		t.Fatal("missing redaction")
	}
	go func() { pipe.close(); close(closed) }()
	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("stop blocked by keychain authorization")
	}
	denied(pending)
	if _, err := os.Stat(filepath.Dir(pipe.path)); !os.IsNotExist(err) {
		t.Fatal("login socket directory not removed")
	}
}

func TestLoginIntegration(t *testing.T) {
	for _, browser := range []string{"headless", "ego"} {
		t.Run(browser, func(t *testing.T) {
			if browser == "headless" && os.Getenv("WORKBENCH_INTEGRATION") != "1" || browser == "ego" && os.Getenv("WORKBENCH_EGO_INTEGRATION") != "1" {
				t.Skip("enable browser integration tests")
			}
			w := newTestApp(t)
			// This scenario waits for all five pages to be open concurrently.
			if err := w.configure(AgentSettings{Workers: 5}, true); err != nil {
				t.Fatal(err)
			}
			var posted, arrived, assertions atomic.Int32
			allStarted := make(chan struct{})
			paths := []string{"/login", "/cross", "/yaml", "/unsafe", "/plain"}
			server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
				rw.Header().Set("Content-Type", "text/html;charset=utf-8")
				if r.Method == "GET" && slices.Contains(paths, r.URL.Path) {
					if arrived.Add(1) == int32(len(paths)) {
						close(allStarted)
					}
					select {
					case <-allStarted:
					case <-r.Context().Done():
						return
					case <-time.After(18 * time.Second):
						t.Error("five browser operations did not overlap")
						return
					}
				}
				switch r.URL.Path {
				case "/v1/chat/completions":
					b, _ := io.ReadAll(r.Body)
					if bytes.Contains(b, []byte(fakeUser)) || bytes.Contains(b, []byte(strings.TrimSpace(fakePass))) || !bytes.Contains(b, []byte("StatementIsTruthy")) || r.Header.Get("Authorization") != "Bearer "+demoKey {
						t.Error("unexpected model payload")
						rw.WriteHeader(400)
						return
					}
					assertions.Add(1)
					rw.Header().Set("Content-Type", "application/json")
					fmt.Fprint(rw, `{"id":"mock","object":"chat.completion","model":"deepseek-flash","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"<data-json>{\"StatementIsTruthy\":true}</data-json>"}}]}`)
				case "/ok":
					posted.Add(1)
					if r.Method != "POST" || r.FormValue("username") != fakeUser || r.FormValue("password") != fakePass {
						rw.WriteHeader(400)
						return
					}
					fmt.Fprint(rw, `<title>Welcome</title><main>Dashboard</main><label>Dropdown (select)<select><option>One</option><option>Two</option></select></label>`)
				case "/plain":
					fmt.Fprint(rw, "<title>Welcome</title><main>Dashboard</main>")
				default:
					action := "/ok"
					method := "post"
					if r.URL.Path == "/cross" {
						action = "https://other.invalid/"
					}
					if r.URL.Path == "/unsafe" {
						method = "get"
					}
					fmt.Fprintf(rw, `<title>Login</title><form action="%s" method="%s"><input name="username" autocomplete="username"><input type="password" name="password"><button>登录</button></form>`, action, method)
				}
			}))
			defer server.Close()
			var ids []string
			for i, path := range paths {
				c := TestCase{Name: fmt.Sprint("本地 ", i), Mode: "script", URL: server.URL + path, Script: `await expect(page).toHaveTitle('Welcome')
if (process.env.WB_LOGIN_SOCKET) throw Error('unexpected IPC info')`, EgoScript: `assert.equal(await page.title(),'Welcome')`}
				if i == 0 {
					c.Mode = "ai"
					c.Steps = "在 Dropdown (select) 中选择 Two"
					c.Expected = "已选中 Two"
				}
				if i == 2 {
					c.Mode = "yaml"
					c.YAML = "tasks:\n  - flow:\n      - javascript: |\n          if (document.title !== 'Welcome') throw Error('not logged in')\n      - recordToReport: 完成"
				}
				var err error
				if i == 4 {
					c, err = w.SaveCase(c)
				} else {
					c, err = w.SaveCaseWithLogin(c, changeFor(c.URL))
				}
				if err != nil {
					t.Fatal(err)
				}
				ids = append(ids, c.ID)
			}
			p, err := w.SaveProvider(mockProvider(server.URL+"/v1"), demoKey)
			if err != nil {
				t.Fatal(err)
			}
			task, err := w.launch(ids, browser, false, 7, p.ID+":deepseek-flash", nil)
			if err != nil {
				t.Fatal(err)
			}
			waitTask(t, task.done)
			r := w.Current()
			if arrived.Load() != 5 || assertions.Load() != 1 || !r.Cases[0].Generated {
				t.Errorf("expected 5 concurrent page loads and 1 AI assertion with generated script, got %d, %d and %v", arrived.Load(), assertions.Load(), r.Cases[0].Generated)
			}
			if browser == "ego" {
				spaces := map[int]bool{}
				for _, c := range r.Cases {
					spaces[c.EgoSpace] = true
				}
				if len(spaces) != 5 || spaces[0] {
					t.Fatal("expected 5 distinct ego lite spaces")
				}
			}
			if r.Workers != 5 || posted.Load() != 2 || !r.Report || !r.Replay {
				t.Errorf("workers %d, POSTs %d, report %v, replay %v, err %s", r.Workers, posted.Load(), r.Report, r.Replay, r.Error)
			}
			for i, c := range r.Cases {
				success := i%2 == 0
				if (c.Status == "passed") != success || c.Screenshot != success || (c.Video != "") != success || (i == 1 && !strings.Contains(c.Error, "其他网站")) || (i == 3 && !strings.Contains(c.Error, "阻止")) {
					t.Errorf("case %d status=%s screenshot=%t video=%s err=%s", i, c.Status, c.Screenshot, c.Video, c.Error)
				}
			}
			assertNoLogin(t, w)
		})
	}
}

func TestLoginScriptIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("enable browser integration tests")
	}
	w := newTestApp(t)
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Content-Type", "text/html;charset=utf-8")
		if r.URL.RawQuery != "" {
			t.Error("unexpected URL query")
		}
		fmt.Fprint(rw, `<form><input name="username"><input type="password" name="password"><button>Sign in</button></form>
  <script>fetch('/before-form');document.querySelector('form').onsubmit = e=>{
    fetch('/during-form')
    e.preventDefault();const value = e.target.elements.password.value
    if(location.pathname === '/echo') {document.body.innerText=value; return}
    document.body.innerHTML='<main>Signed in</main>'
  }</script>`)
	}))
	defer srv.Close()
	var ids []string
	for _, path := range []string{"/echo", "/missing", "/spa"} {
		row := TestCase{Name: path, Mode: "script", URL: srv.URL + path, Script: `await expect(page.locator('main')).toHaveText('Signed in')
await page.evaluate(()=>fetch('/after-form').then(r=>r.status))`}
		c, err := w.SaveCaseWithLogin(row, changeFor(row.URL))
		if err != nil {
			t.Fatal(err)
		}
		if path == "/missing" {
			delete(w.store.(memoryKeys), w.loginKey(c))
		}
		ids = append(ids, c.ID)
	}
	task, err := w.launch(ids, "headless", false, 1, "unused", nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	cases := w.Current().Cases
	for i, want := range []string{"敏感内容", "钥匙串"} {
		if cases[i].Status != "failed" || cases[i].Screenshot || cases[i].Video != "" || !strings.Contains(cases[i].Error, want) {
			t.Fatalf("case %d failed to protect login", i)
		}
	}
	for i := 0; i < 2; i++ {
		if c := cases[i].Capture; c == nil || !c.Unavailable || len(c.Calls) > 0 {
			t.Errorf("unexpected capture during failed login %d: %+v", i, c)
		}
	}
	if c := cases[2].Capture; c == nil || len(c.Calls) != 1 || c.Calls[0].Path != "/after-form" {
		t.Fatalf("SPA should capture only the post-login call: %+v", c)
	}
	if cases[2].Status != "passed" || !cases[2].Screenshot || cases[2].Video == "" {
		t.Fatalf("SPA login: %s", cases[2].Error)
	}
	assertNoLogin(t, w)
}
