package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Exercise the actual binary and stdio transport, not an in-process mock.
// Keep real tests on loopback, with a fresh workspace and no model or login.
func TestAgentServiceIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_INTEGRATION=1 to run external clients and Chromium")
	}
	w := newTestApp(t)
	exe := filepath.Join(t.TempDir(), "workbench 测试")
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	build := exec.CommandContext(t.Context(), "go", "build", "-o", exe, "./backend")
	build.Dir = w.root
	if data, err := build.CombinedOutput(); err != nil {
		t.Fatal(err, string(data))
	}
	t.Setenv("MIDSCENE_WORKBENCH_HOME", w.home)
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	grant := ProjectGrant{ProjectID: "default", Read: true, Run: true, Script: true, Draft: true, Screenshot: true}
	grantForTest(t, w, grant)
	var running, peak, retries, crashes atomic.Int32
	blockA := make(chan struct{}, 2)
	blockB := make(chan struct{})
	var countA, countB atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/favicon.ico" {
			return
		}
		n := running.Add(1)
		defer running.Add(-1)
		for old := peak.Load(); n > old && !peak.CompareAndSwap(old, n); old = peak.Load() {
		}
		var gate chan struct{}
		switch r.URL.Path {
		case "/a":
			countA.Add(1)
			gate = blockA
		case "/b":
			countB.Add(1)
			gate = blockB
		case "/failure":
			retries.Add(1)
		case "/crash":
			crashes.Add(1)
			gate = make(chan struct{})
		}
		if gate != nil {
			select {
			case <-gate:
			case <-r.Context().Done():
				return
			case <-time.After(35 * time.Second):
				return
			}
		}
		out.Header().Set("Content-Type", "text/html; charset=UTF-8")
		fmt.Fprint(out, "<title>ready</title><h1>ok</h1>")
	}))
	defer srv.Close()
	defer srv.CloseClientConnections()
	var ids []string
	for i, route := range []string{"/a", "/a", "/a", "/b", "/b", "/failure", "/ok", "/crash"} {
		code := "await expect(page).toHaveTitle('ready')"
		if route == "/failure" {
			code = "await expect(page).toHaveTitle('expected failure',{timeout:200})"
		}
		c, err := w.SaveCase(TestCase{Name: fmt.Sprintf("并行 %d", i), ProjectID: "default", URL: srv.URL + route, Mode: "script", Script: code})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, c.ID)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	var service *exec.Cmd
	start := func() {
		t.Helper()
		service = exec.CommandContext(ctx, exe, "workbench-service")
		service.Stderr = os.Stderr
		if err := service.Start(); err != nil {
			t.Fatal(err)
		}
		waitFor(t, func() bool {
			c, err := (&localClient{home: w.home}).dial()
			if err != nil {
				return false
			}
			c.Close()
			return true
		})
		p, err := socketAddress(w.home)
		if err != nil {
			t.Fatal(err)
		}
		if runtime.GOOS == "windows" {
			if !validServiceAddress(p) {
				t.Fatal("not a local service pipe")
			}
			return
		}
		for path, mode := range map[string]os.FileMode{p: 0600, filepath.Dir(p): 0700, servicePath(w.home): 0600} {
			if f, e := os.Stat(path); e != nil || f.Mode().Perm() != mode {
				t.Fatal("unexpected local permissions", mode, e)
			}
		}
	}
	start()
	defer func() { _ = service.Process.Kill(); _ = service.Wait() }()
	cli := func(args ...string) agentReply {
		t.Helper()
		cmd := exec.CommandContext(ctx, exe, append([]string{"agent"}, append(args, "--json")...)...)
		data, e := cmd.Output()
		var row agentReply
		if e != nil || json.Unmarshal(data, &row) != nil {
			t.Fatal("CLI", args, e, string(data))
		}
		return row
	}
	var session *mcp.ClientSession
	connect := func() {
		t.Helper()
		client := mcp.NewClient(&mcp.Implementation{Name: "workbench-test", Version: "1"}, nil)
		var err error
		session, err = client.Connect(ctx, &mcp.CommandTransport{Command: exec.CommandContext(ctx, exe, "mcp")}, nil)
		if err != nil {
			t.Fatal(err)
		}
	}
	call := func(name string, args any) *mcp.CallToolResult {
		t.Helper()
		result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || result.IsError {
			t.Fatal(name, err, result)
		}
		return result
	}
	rpc := func(name string, args any) agentReply {
		t.Helper()
		result := call(name, args)
		var reply agentReply
		data, err := json.Marshal(result.StructuredContent)
		if err != nil || json.Unmarshal(data, &reply) != nil || reply == nil {
			t.Fatalf("%s did not return a JSON object", name)
		}
		return reply
	}
	connect()
	defer func() { _ = session.Close() }()
	if got := rpc("get_environment", agentReply{}); got["tools"] != float64(len(toolNames)) || got["enabled"] != true || got["modelConfigured"] != false {
		t.Fatal("bad environment", got)
	}
	// A private, intentionally invalid override must be seen by this e2e
	// invocation even when MCP started the service with different settings.
	// Both the key and the endpoint are local test values.
	check := exec.CommandContext(ctx, exe, "e2e", "--check-model", "--model", "env")
	check.Env = append(os.Environ(), "MIDSCENE_MODEL_BASE_URL="+srv.URL+"/v1", "MIDSCENE_MODEL_API_KEY="+demoKey, "MIDSCENE_MODEL_FAMILY=ignored-test-family")
	if data, err := check.CombinedOutput(); err == nil || !bytes.Contains(data, []byte("MIDSCENE_MODEL_FAMILY")) || bytes.Contains(data, []byte(demoKey)) {
		t.Fatal("e2e did not isolate the model override")
	}
	if rpc("get_environment", agentReply{})["modelConfigured"] != false {
		t.Fatal("e2e override affected the shared service")
	}
	create := agentReply{"projectId": "default", "mode": "ai", "name": "未批准", "url": srv.URL, "steps": "打开", "expected": "成功"}
	rpc("submit_draft", agentReply{"drafts": []any{create}})
	if result := cli("search", "未批准", "--kind", "draft"); result["total"] != float64(1) {
		t.Fatal("draft not found", result)
	}
	if result := rpc("search_workbench", agentReply{"query": "未批准", "kind": "case"}); result["total"] != float64(0) {
		t.Fatal("draft reached library")
	}
	a := cli("run", "--case", strings.Join(ids[:3], ","), "--workers", "2", "--headless", "--request-id", "batch-a", "--async")["runId"].(string)
	waitFor(t, func() bool { return countA.Load() == 2 })
	again := rpc("run_tests", agentReply{"caseIds": ids[:3], "workers": 2, "browser": "headless", "requestId": "batch-a"})
	if again["runId"] != a {
		t.Fatal("CLI/MCP idempotency failed")
	}
	b := rpc("run_tests", agentReply{"caseIds": ids[3:5], "headless": true, "requestId": "batch-b"})["runId"].(string)
	if e := session.Close(); e != nil {
		t.Fatal(e)
	}
	// At this point both the CLI and MCP process have exited. Both batches
	// must survive. Observe via the same typed client as a reopened desktop.
	host := &localClient{root: w.root, home: w.home}
	defer host.close()
	desktop := &Desktop{client: host}
	waitFor(t, func() bool { board, e := desktop.Board(); return e == nil && len(board.Active) == 2 && board.Used == 2 })
	if err := desktop.Configure(AgentSettings{Workers: 1, Enabled: true, Grants: []ProjectGrant{grant}}); err != nil {
		t.Fatal(err)
	}
	blockA <- struct{}{}
	waitFor(t, func() bool { board, e := desktop.Board(); return e == nil && board.Used == 1 })
	if countB.Load() != 0 || countA.Load() != 2 {
		t.Fatal("new task launched over reduced limit")
	}
	connect()
	rpc("stop_run", agentReply{"runId": a})
	waitFor(t, func() bool { return countB.Load() == 1 })
	if err := desktop.Configure(AgentSettings{Workers: 2, Enabled: true, Grants: []ProjectGrant{grant}}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return countB.Load() == 2 && running.Load() == 2 })
	close(blockB)
	waitFor(t, func() bool {
		board, err := desktop.Board()
		return err == nil && len(board.Active) == 0 && board.Used == 0
	})
	if peak.Load() != 2 || countA.Load() != 2 || countB.Load() != 2 {
		t.Fatal("incorrect global concurrency or cancellation", peak.Load(), countA.Load(), countB.Load())
	}
	if rpc("get_run", agentReply{"runId": a})["status"] != "canceled" || cli("runs", "status", b)["status"] != "passed" {
		t.Fatal("stop affected other batch")
	}
	shot := call("get_screenshot", agentReply{"runId": b, "caseId": ids[3]})
	img, ok := shot.Content[0].(*mcp.ImageContent)
	if !ok || img.MIMEType != "image/png" {
		t.Fatal("not an MCP image")
	}
	size, err := png.DecodeConfig(bytes.NewReader(img.Data))
	if err != nil || size.Width != 1920 || size.Height != 1080 {
		t.Fatal("incorrect resolution", size, err)
	}
	if search := rpc("search_workbench", agentReply{"query": "并行 通过", "kind": "run", "status": "passed"}); search["total"] != float64(3) {
		t.Fatal("incomplete running history", search)
	}
	failed := rpc("run_tests", agentReply{"caseIds": ids[5:7], "headless": true})["runId"].(string)
	done := func(id string) {
		t.Helper()
		waitFor(t, func() bool { r, e := localCall[Run](host, "run", desktopArgs{ID: id}); return e == nil && complete(r) })
	}
	done(failed)
	retry := rpc("retry_failed", agentReply{"runId": failed, "requestId": "failure-only"})
	if retry["total"] != float64(1) || retry["parentId"] != failed {
		t.Fatal("retried passing cases", retry)
	}
	retryID := retry["runId"].(string)
	done(retryID)
	compare := rpc("compare_runs", agentReply{"runId": retryID, "baseRunId": failed})
	if !strings.Contains(fmt.Sprint(compare["findings"]), "持续失败") || retries.Load() != 2 {
		t.Fatal("unexpected retry", compare)
	}
	// Kill only the test's own server after one committed case and an in-flight
	// page. Restart from the same workspace and never replay either action.
	interrupted := cli("run", "--case", strings.Join(ids[6:], ","), "--workers", "1", "--headless", "--request-id", "crash-test", "--async")["runId"].(string)
	waitFor(t, func() bool { return crashes.Load() == 1 })
	path, err := socketAddress(w.home)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = service.Wait()
	if runtime.GOOS != "windows" {
		defer os.Remove(filepath.Dir(path))
		defer os.Remove(path)
	}
	waitFor(t, func() bool { return running.Load() == 0 })
	start()
	if _, err := desktop.Board(); err == nil {
		t.Fatal("missing connection failure after restart")
	}
	if board, err := desktop.Board(); err != nil || len(board.Active) != 0 {
		t.Fatal("failed to reconnect", err)
	}
	_ = session.Close()
	connect()
	status := rpc("get_run", agentReply{"runId": interrupted})
	counts := status["counts"].(map[string]any)
	if status["status"] != "interrupted" || counts["passed"] != float64(1) || counts["interrupted"] != float64(1) {
		t.Fatal("failed crash recovery", status)
	}
	duplicate := rpc("run_tests", agentReply{"caseIds": ids[6:], "workers": 1, "headless": true, "requestId": "crash-test"})
	if duplicate["runId"] != interrupted || duplicate["status"] != "interrupted" || crashes.Load() != 1 {
		t.Fatal("restarted a stopped action", duplicate)
	}
	if cli("runs", "status", b)["status"] != "passed" {
		t.Fatal("lost completed batch")
	}
	if fileExists(filepath.Join(w.home, "runs", interrupted, "input.json")) {
		t.Fatal("retained temporary input")
	}
}
