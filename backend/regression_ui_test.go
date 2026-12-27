package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"sync/atomic"
	"testing"
	"time"
)

// A real browser runs the UI while a second Chromium runs the suite. The
// isolated test host only accepts the methods used by this journey.
func TestRegressionWorkbenchUI(t *testing.T) {
	if os.Getenv("WORKBENCH_REGRESSION_UI") != "1" {
		t.Skip("enable local UI integration")
	}
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}, media: w}
	var one, two atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		out.Header().Set("Content-Type", "text/html; charset=utf-8")
		title := "Ready"
		switch r.URL.Path {
		case "/orders":
			one.Add(1)
		case "/permissions":
			if two.Add(1) == 2 {
				title = "403"
			}
		default:
			out.WriteHeader(204)
			return
		}
		if r.URL.RawQuery != "id=3&id=4" {
			t.Error("URL query was modified")
		}
		// Use a legible, stable fixture so the side-by-side views also work
		// as a visual check at the UI's thumbnail size.
		fmt.Fprintf(out, `<!doctype html><title>%s</title><style>
		body {margin:0; display:grid; place-items:center; height:100vh; background:#f0f4fa; color:#343957; font:48px system-ui}
		main {padding:70px 100px; background:white; border-radius:32px; width:850px}
		h1 {margin:20px 0 0; font-size:150px; color:#097960}
		h1[data-state="403"] {color:#b52646}
		</style><main>本机回归测试 · %s<h1 data-state="%s">%s</h1></main>`, title, r.URL.Path, title, title)
	}))
	defer server.Close()
	group, err := d.SaveProject(Project{Name: "second"}, "")
	if err != nil {
		t.Fatal(err)
	}
	c := TestCase{Name: "创建订单", URL: "https://dev.example.invalid/orders?id=3&id=4#confirm", Mode: "script", Script: `await expect(page).toHaveURL(/#confirm$/)
await expect(page).toHaveTitle('Ready',{timeout:300})`, ProjectID: "default"}
	a, err := d.SaveCase(c)
	if err != nil {
		t.Fatal(err)
	}
	c.ProjectID = group.ID
	c.Name = "权限验证"
	c.URL = "https://dev.example.invalid/permissions?id=3&id=4#confirm"
	b, err := d.SaveCase(c)
	if err != nil {
		t.Fatal(err)
	}
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "本机测试", Mappings: []SiteMapping{{From: "https://dev.example.invalid", To: server.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "回归检查", Workers: 2, Browser: "headless", CaseIDs: []string{a.ID, b.ID}, EnvironmentID: env.ID})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 140*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, nodeBinary(), "scripts/verify-regression.mjs", server.URL)
	cmd.Dir = w.root
	cmd.Env = connection{}.env()
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewScanner(out)
	enc := json.NewEncoder(in)
	for reader.Scan() {
		var q struct {
			ID   int
			Name string
			Args []json.RawMessage
		}
		if err = json.Unmarshal(reader.Bytes(), &q); err != nil {
			cancel()
			t.Error(err)
			break
		}
		value, err := regressionUIRequest(&d, q.Name, q.Args, suite.ID, server.URL)
		reply := map[string]any{"id": q.ID, "value": value}
		if err != nil {
			reply["error"] = err.Error()
			t.Error(q.Name, err)
		}
		if err = enc.Encode(reply); err != nil {
			break
		}
	}
	_ = in.Close()
	if err = cmd.Wait(); err != nil {
		t.Fatal(err, reader.Err())
	}
	rows, err := w.History()
	if err != nil || len(rows) != 3 || one.Load() != 2 || two.Load() != 3 {
		t.Fatalf("runs %d requests %d %d err %v", len(rows), one.Load(), two.Load(), err)
	}
	if rows[0].ParentID != rows[1].ID || rows[0].Status != "passed" || rows[0].Cases[0].ID != b.ID || rows[1].Cases[1].FailureKind != "断言" || rows[1].Cases[1].FailedStep != 3 || rows[2].Status != "passed" {
		t.Fatal("wrong baseline, phase or retry")
	}
}
func regressionUIRequest(d *Desktop, name string, args []json.RawMessage, suiteID, origin string) (any, error) {
	var first, second string
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &first)
	}
	if len(args) > 1 {
		_ = json.Unmarshal(args[1], &second)
	}
	switch name {
	case "Library":
		return d.Library()
	case "BoardChanges":
		return d.BoardChanges(first)
	case "RuntimeStatus":
		return d.RuntimeStatus()
	case "Board":
		return d.Board()
	case "Environment":
		return EnvInfo{}, nil
	case "InitializeLimit":
		return nil, nil
	case "RunDetail":
		return d.RunDetail(first)
	case "RecentResults":
		return d.RecentResults()
	case "Diagnose":
		return d.Diagnose(first, second)
	case "Screenshot":
		var i int
		_ = json.Unmarshal(args[1], &i)
		return d.Screenshot(first, i)
	case "HistoryPage":
		var q HistoryQuery
		_ = json.Unmarshal(args[0], &q)
		return d.HistoryPage(q)
	case "PreviewRun", "StartRun":
		var q LaunchRequest
		_ = json.Unmarshal(args[0], &q)
		if q.SuiteID != suiteID && q.RetryID == "" {
			break
		}
		plan, err := d.PreviewRun(q)
		if err != nil {
			return nil, err
		}
		for _, c := range plan.Cases {
			if loginSite(c.URL) != origin || c.UsesAI || c.Login {
				return nil, errors.New("non-fixture target")
			}
		}
		if name == "PreviewRun" {
			return plan, nil
		}
		return d.StartRun(q)
	}
	return nil, errors.New("unexpected UI test method")
}
