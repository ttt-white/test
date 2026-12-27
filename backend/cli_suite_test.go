package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCLISuiteReports(t *testing.T) {
	w := newTestApp(t)
	s := matrixFixture(t, w, "https://suite.example")
	env, err := w.saveEnvironment(SiteEnvironment{Name: "开发", Mappings: []SiteMapping{{"https://else.example", "https://test.example"}}})
	if err != nil {
		t.Fatal(err)
	}
	sid, eid, err := resolveCLIPresets(w.Library(), s.Name, env.Name)
	if err != nil || sid != s.ID || eid != env.ID {
		t.Fatal(err)
	}
	if err = w.cli([]string{"--suite", s.ID, "--environment", env.ID}); err == nil || !strings.Contains(err.Error(), "未映射") {
		t.Fatal(err)
	}
	if err = w.cli([]string{"--suite", s.ID, "--case", "other"}); err == nil {
		t.Fatal("ambiguous selector")
	}
	if cliExitCode(nil) != 0 || cliExitCode(errTestBatch) != 1 || cliExitCode(errors.New("bad flags")) != 2 {
		t.Fatal("exit codes")
	}
	r := Run{Status: "failed", Cases: []CaseResult{{Name: "private", Status: "failed", Error: "local", Mode: "script"}}}
	dir := t.TempDir()
	if err = exportCLIReports(r, dir); err != nil {
		t.Fatal(err)
	}
	summary, err := os.ReadFile(filepath.Join(dir, "summary.json"))
	if err != nil || !json.Valid(summary) || strings.Contains(string(summary), "private") || strings.Contains(string(summary), "local") {
		t.Fatal(err)
	}
	junit, err := os.ReadFile(filepath.Join(dir, "junit.xml"))
	if err != nil || !strings.Contains(string(junit), "<failure") {
		t.Fatal(err)
	}
}
func TestCLILocalSuite(t *testing.T) {
	if os.Getenv("WORKBENCH_MATRIX") != "1" {
		t.Skip("local browser")
	}
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) { rw.Write([]byte("<title>ok</title>")) }))
	defer srv.Close()
	w := newTestApp(t)
	w.state.Video = "off"
	c, err := w.SaveCase(TestCase{Name: "local", URL: "https://suite.example", Mode: "script", Script: "await expect(page).toHaveTitle('ok')"})
	if err != nil {
		t.Fatal(err)
	}
	s, err := w.saveSuite(Suite{Name: "浏览器", CaseIDs: []string{c.ID}, Browser: "headless", Workers: 1})
	if err != nil {
		t.Fatal(err)
	}
	env, err := w.saveEnvironment(SiteEnvironment{Name: "local", Mappings: []SiteMapping{{c.URL, srv.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err = w.cli([]string{"--suite", s.Name, "--environment", env.ID, "--output-dir", dir}); err != nil {
		t.Fatal(err)
	}
	if !fileExists(filepath.Join(dir, "junit.xml")) || !fileExists(filepath.Join(dir, "summary.json")) {
		t.Fatal("missing reports")
	}
}
