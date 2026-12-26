package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func grantForTest(t *testing.T, w *Workbench, grants ...ProjectGrant) {
	t.Helper()
	if err := w.configure(AgentSettings{Enabled: true, Workers: 2, Grants: grants}, false); err != nil {
		t.Fatal(err)
	}
}
func requireDenied(t *testing.T, w *Workbench, in agentInput) {
	t.Helper()
	if data, err := w.agent("cli", in); !errors.Is(err, errPermission) || data != nil {
		t.Fatalf("wanted permission error for %s, got %v", in.Op, err)
	}
}
func TestAgentPermissions(t *testing.T) {
	w := newTestApp(t)
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	if w.board().Limit != 4 {
		t.Fatal("wrong global default")
	}
	if err := w.configure(AgentSettings{Workers: 7}, true); err != nil {
		t.Fatal(err)
	}
	if err := w.configure(AgentSettings{Workers: 1}, true); err != nil || w.board().Limit != 7 {
		t.Fatal("migrated limit overwritten")
	}
	for _, op := range toolNames {
		if op != "get_environment" {
			requireDenied(t, w, agentInput{Op: op})
		}
	}
	child, err := w.SaveProject(Project{Name: "child", ParentID: "default"}, "")
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := w.SaveProject(Project{Name: "leaf", ParentID: child.ID}, "")
	if err != nil {
		t.Fatal(err)
	}
	parent := ProjectGrant{ProjectID: "default", Read: true, Run: true, Descendants: true}
	grantForTest(t, w, parent)
	if g := w.Library().grant(leaf.ID); !g.Run || g.Paid || g.Login || g.Ego || g.Script || g.Draft || g.Screenshot {
		t.Fatal("incorrect inheritance", g)
	}
	c := TestCase{Name: "script", Mode: "script", URL: "https://example.test", Script: "await page.title()", ProjectID: leaf.ID}
	c, err = w.SaveCase(c)
	if err != nil {
		t.Fatal(err)
	}
	hidden := ProjectGrant{ProjectID: child.ID, Descendants: true}
	grantForTest(t, w, parent, hidden)
	if w.Library().grant(leaf.ID).Read {
		t.Fatal("explicit deny did not block inherited read")
	}
	requireDenied(t, w, agentInput{Op: "get_case", CaseID: c.ID})
	requireDenied(t, w, agentInput{Op: "run_tests", ProjectID: "default"})
	requireDenied(t, w, agentInput{Op: "submit_draft", Drafts: []draftInput{{ProjectID: "default"}}})
	listing, e := w.agent("mcp", agentInput{Op: "list_cases", Search: "script"})
	if e != nil || listing["total"] != 0 {
		t.Fatal("private case in list", e)
	}
	grantForTest(t, w, parent, hidden, ProjectGrant{ProjectID: leaf.ID, Read: true, Run: true})
	if !w.Library().grant(leaf.ID).Read {
		t.Fatal("explicit grant ignored")
	}
	requireDenied(t, w, agentInput{Op: "run_tests", CaseIDs: []string{c.ID}})
	requireDenied(t, w, agentInput{Op: "run_tests", CaseIDs: []string{"todo-add"}})
	requireDenied(t, w, agentInput{Op: "run_smoke", Browser: "ego"})
	requireDenied(t, w, agentInput{Op: "run_smoke", Browser: "ego", ProjectID: leaf.ID})
	parent.Script = true
	grantForTest(t, w, parent)
	if _, err := w.SaveCaseWithLogin(c, changeFor(c.URL)); err != nil {
		t.Fatal(err)
	}
	requireDenied(t, w, agentInput{Op: "run_tests", CaseIDs: []string{c.ID}})
	if err = w.MoveCases([]string{c.ID}, ""); err != nil {
		t.Fatal(err)
	}
	requireDenied(t, w, agentInput{Op: "get_case", CaseID: c.ID})
	if dirs, _ := os.ReadDir(filepath.Join(w.home, "runs")); len(dirs) != 0 {
		t.Fatal("denied batch started")
	}
	assertNoLogin(t, w)
}
func TestAgentYAMLRequirements(t *testing.T) {
	w := newTestApp(t)
	rows := []TestCase{}
	for i, flow := range []string{"{sleep: 1}", "{javascript: 'document.title'}", "{aiAssert: visible}", "{javascript: 'document.title'}, {aiAct: click}"} {
		row, err := w.SaveCase(TestCase{Name: fmt.Sprint(i), ProjectID: "default", Mode: "yaml", URL: "https://example.test", YAML: "tasks: [{flow: [" + flow + "]}]"})
		if err != nil {
			t.Fatal(err)
		}
		rows = append(rows, row)
	}
	req := map[string]caseRequirements{}
	if model, err := w.inspectCases(rows, req); err != nil || !model {
		t.Fatal(err)
	}
	g := ProjectGrant{ProjectID: "default", Read: true, Run: true}
	grantForTest(t, w, g)
	for i, c := range rows {
		if need := req[c.ID]; need.script != (i%2 == 1) || need.model != (i >= 2) {
			t.Fatalf("wrong YAML permissions for item %d", i)
		}
		if i != 0 {
			requireDenied(t, w, agentInput{Op: "run_tests", CaseIDs: []string{rows[0].ID, c.ID}})
		}
	}
	g.Paid = true
	grantForTest(t, w, g)
	requireDenied(t, w, agentInput{Op: "run_tests", CaseIDs: []string{rows[3].ID}})
	if len(w.board().Active) != 0 {
		t.Fatal("partially started a denied batch")
	}
}
func TestDraftTransaction(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true, Draft: true})
	original := w.Library().Cases[0]
	original, err := w.SaveCaseWithLogin(original, changeFor(original.URL))
	if err != nil {
		t.Fatal(err)
	}
	change := draftInput{CaseID: original.ID, BaseVersion: caseVersion(original), ProjectID: original.ProjectID, Name: "修改内容", URL: original.URL, Steps: "点击确定", Expected: "已提交", Mode: "ai"}
	add := draftInput{ProjectID: "default", Name: "新增", Mode: "script", URL: original.URL, Script: "await page.title()", EgoScript: "await page.snapshot()"}
	if _, err = w.submitDrafts("mcp", []draftInput{add, {ProjectID: "unlisted"}}); !errors.Is(err, errPermission) || len(w.Library().Drafts) > 0 {
		t.Fatal("non-atomic draft submission")
	}
	drafts, err := w.submitDrafts("mcp", []draftInput{add, change})
	if err != nil || len(drafts) != 2 || len(w.Library().Cases) != 5 || w.board().Pending != 2 {
		t.Fatal("draft committed prematurely", err)
	}
	items := []ReviewItem{{ID: drafts[0].ID, Case: drafts[0].Case}, {ID: drafts[1].ID, Case: drafts[1].Case}}
	items[0].Case.Name = "编辑后的草稿"
	items[0].Case.HasLogin = true
	if err = w.review(items[:1], "save"); err != nil || w.Library().Drafts[0].Case.HasLogin {
		t.Fatal("draft forged login", err)
	}
	original.Name = "独立编辑"
	if _, err = w.SaveCase(original); err != nil {
		t.Fatal(err)
	}
	if err = w.review(items, "accept"); !errors.Is(err, errConflict) || len(w.Library().Cases) != 5 || w.board().Pending != 2 {
		t.Fatal("committed a stale batch", err)
	}
	if err = w.review(items, "reject"); err != nil || w.board().Pending != 0 {
		t.Fatal(err)
	}
	change.BaseVersion = caseVersion(original)
	drafts, err = w.submitDrafts("cli", []draftInput{change, add})
	if err != nil {
		t.Fatal(err)
	}
	items = []ReviewItem{{ID: drafts[0].ID, Case: drafts[0].Case}, {ID: drafts[1].ID, Case: drafts[1].Case}}
	if err = w.review(items, "accept"); err != nil {
		t.Fatal(err)
	}
	if err = w.review(items, "accept"); err == nil {
		t.Fatal("duplicate acceptance")
	}
	other, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	c, _ := other.Library().caseByID(original.ID)
	if c.Name != change.Name || c.Script != original.Script || !c.HasLogin || len(other.Library().Cases) != 6 || other.Library().Drafts[1].Status != "accepted" {
		t.Fatal("lost draft state, existing script or login")
	}
	change.BaseVersion = caseVersion(c)
	change.URL = "https://example.test/new"
	if _, err = w.submitDrafts("cli", []draftInput{change}); !errors.Is(err, errSiteChanged) {
		t.Fatal("login reused across origins", err)
	}
	assertNoLogin(t, w)
}

func saveTestRun(t *testing.T, w *Workbench, r Run) string {
	t.Helper()
	dir := filepath.Join(w.home, "runs", r.ID)
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(filepath.Join(dir, "result.json"), r); err != nil {
		t.Fatal(err)
	}
	return dir
}
func TestAgentResultsAndAudit(t *testing.T) {
	w := newTestApp(t)
	g := ProjectGrant{ProjectID: "default", Read: true, Run: true}
	grantForTest(t, w, g)
	c := w.Library().Cases[0]
	c.Steps = "token=" + demoKey
	c.URL += "?password=" + demoKey
	c.Name = "Bearer " + demoKey
	if _, err := w.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	r := Run{ID: "local", Status: "failed", Source: "desktop", Browser: "headless", Model: demoKey, Error: demoKey, Cases: []CaseResult{{ID: c.ID, ProjectID: "default", Status: "failed", Name: c.Name, Mode: "ai", UsesAI: true, Error: "expect(page) " + demoKey, Screenshot: true, Video: demoKey, Steps: []Step{{Text: "打开 " + c.URL, At: 2}, {Text: demoKey, At: 3}}}}}
	dir := saveTestRun(t, w, r)
	png := []byte("\x89PNG\r\n\x1a\nsynthetic")
	if err := os.WriteFile(filepath.Join(dir, shotName(0)), png, 0600); err != nil {
		t.Fatal(err)
	}
	shot := agentInput{Op: "get_screenshot", RunID: r.ID, CaseID: c.ID}
	requireDenied(t, w, shot)
	requireDenied(t, w, agentInput{Op: "stop_run", RunID: r.ID})
	for _, op := range []string{"get_case", "get_run", "get_run_logs", "list_runs", "list_cases", "diagnose_run"} {
		reply, err := w.agent("cli", agentInput{Op: op, CaseID: c.ID, RunID: r.ID})
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(reply)
		if bytes.Contains(b, []byte(demoKey)) || bytes.Contains(b, []byte("image/png")) || bytes.Contains(b, []byte(w.home)) {
			t.Fatal("secret or private artifact in " + op)
		}
	}
	g.Screenshot = true
	grantForTest(t, w, g)
	if got, err := w.agent("mcp", shot); err != nil || !strings.HasPrefix(fmt.Sprint(got["image"]), "data:image/png;") {
		t.Fatal("authorized screenshot failed", err)
	}
	shot.CaseID = "../../outside"
	requireDenied(t, w, shot)
	r.Source = "mcp"
	if !errors.Is(w.Library().canStop(r), errPermission) {
		t.Fatal("stop bypassed paid grant")
	}
	if err := w.MoveCases([]string{c.ID}, ""); err != nil {
		t.Fatal(err)
	}
	requireDenied(t, w, agentInput{Op: "get_run", RunID: r.ID})
	events := w.auditEntries()
	b, _ := json.Marshal(events)
	if len(events) == 0 || bytes.Contains(b, []byte(demoKey)) || bytes.Contains(b, []byte(c.ID)) || bytes.Contains(b, []byte("outside")) {
		t.Fatal("audit captured request data")
	}
}

func TestCompareAndRetry(t *testing.T) {
	w := newTestApp(t)
	original := w.Library().Cases[0]
	mk := func(id, mode, browser, status string, start int64) Run {
		return Run{ID: id, Browser: browser, Status: status, Started: start, Cases: []CaseResult{{ID: original.ID, ProjectID: "default", Mode: mode, Duration: start, Status: status, Version: id}}}
	}
	for _, r := range []Run{mk("ok", "ai", "headless", "passed", 1), mk("regressed", "ai", "headless", "failed", 2), mk("different-mode", "script", "headless", "passed", 3), mk("other-browser", "ai", "ego", "passed", 4), mk("canceled", "ai", "headless", "canceled", 5), mk("persistent", "ai", "headless", "failed", 6), mk("recovered", "ai", "headless", "passed", 7)} {
		saveTestRun(t, w, r)
	}
	for id, change := range map[string]string{"ok": "首次执行", "regressed": "新增失败", "persistent": "持续失败", "recovered": "恢复通过"} {
		fs, err := w.diagnose(id, "", false)
		if err != nil || len(fs) != 1 || fs[0].Change != change {
			t.Fatal(id, fs, err)
		}
		if id == "persistent" && (!fs[0].Changed || fs[0].LastPassedID != "ok" || fs[0].PreviousID != "regressed" || fs[0].Delta != 4) {
			t.Fatal(fs[0])
		}
	}
	f, err := w.diagnose("persistent", "ok", false)
	if err != nil || f[0].Change != "新增失败" {
		t.Fatal("explicit comparison", err)
	}
	g := ProjectGrant{ProjectID: "default", Read: true, Run: true}
	grantForTest(t, w, g)
	r, _ := w.findRun("persistent")
	r.Cases = append(r.Cases, CaseResult{ID: "ignored", Status: "passed"})
	o, err := w.retryOptions(r, "cli")
	if err != nil || !slices.Equal(o.IDs, []string{original.ID}) || o.ParentID != r.ID {
		t.Fatal("retried wrong cases")
	}
	requireDenied(t, w, agentInput{Op: "retry_failed", RunID: r.ID})
	for msg, category := range map[string]string{"net::ERR_FAILED": "页面加载", "locator.click": "定位", "expect(page) failed": "断言", "Test timeout": "超时", "planning cycle limit": "规划上限", "网站登录": "登录", "模型鉴权失败": "模型", "SyntaxError": "脚本", "未完成": "未知"} {
		if kind, _ := classify(CaseResult{Status: "failed", Error: msg}, ""); kind != category {
			t.Fatal(msg, kind)
		}
	}
}

func TestRecoverInterrupted(t *testing.T) {
	w := newTestApp(t)
	dir := filepath.Join(w.home, "runs", "incomplete")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	r := Run{ID: "incomplete", Status: "running", Started: time.Now().UnixMilli(), Cases: []CaseResult{{Status: "passed"}, {Status: "failed", Error: "kept"}, {Status: "running"}, {Status: "pending"}}}
	if err := writeJSON(filepath.Join(dir, "progress.json"), r); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "input.json"), []byte("[]"), 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := w.recoverRuns(); err != nil {
			t.Fatal(err)
		}
	}
	actual, err := w.findRun(r.ID)
	if err != nil || actual.Status != "interrupted" || !actual.Report || actual.Cases[0].Status != "passed" || actual.Cases[1].Error != "kept" || actual.Cases[2].Status != "interrupted" || actual.Cases[3].Status != "interrupted" || fileExists(filepath.Join(dir, "input.json")) {
		t.Fatal(actual, err)
	}
}

func TestSchedulerTurns(t *testing.T) {
	w := newTestApp(t)
	w.setLimit(1)
	create := func(id string) *task {
		ctx, cancel := context.WithCancel(t.Context())
		_ = ctx
		row := &task{run: Run{ID: id, Status: "running", Workers: 2, Cases: []CaseResult{{Status: "pending"}, {Status: "pending"}}}, held: map[int]bool{}, cancel: cancel}
		w.tasks = append(w.tasks, row)
		return row
	}
	defer func() {
		for _, job := range w.tasks {
			job.cancel()
		}
		w.tasks = nil
	}()
	a, b, c := create("a"), create("b"), create("c")
	enqueue := func(job *task, index int) {
		if !w.enqueue(job, &ticket{index: index, ready: make(chan struct{})}) {
			t.Fatal("rejected ticket")
		}
	}
	enqueue(a, 0)
	enqueue(a, 1)
	enqueue(b, 0)
	enqueue(b, 1)
	enqueue(c, 0)
	if !a.held[0] || w.slots.used != 1 {
		t.Fatal("failed initial grant")
	}
	w.release(a, 0)
	if !b.held[0] || a.held[1] {
		t.Fatal("batch monopolized global slot")
	}
	w.setLimit(2)
	if !c.held[0] || w.slots.used != 2 {
		t.Fatal("missing refill after limit increase")
	}
	if err := w.StopRun("b"); err != nil {
		t.Fatal(err)
	}
	w.setLimit(1)
	w.release(b, 0)
	if len(a.held) > 0 || len(b.queue) > 0 || w.slots.used != 1 {
		t.Fatal("limit reduction or cancellation")
	}
	w.release(c, 0)
	if !a.held[1] || b.held[1] {
		t.Fatal("canceled task received a slot")
	}
}

func TestAgentCLIAndMCP(t *testing.T) {
	w := newTestApp(t)
	client := &localClient{direct: w}
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	command := func(want int, args ...string) agentReply {
		t.Helper()
		var stdout, stderr bytes.Buffer
		code := agentCLI(client, append(args, "--json"), &stdout, &stderr)
		var result agentReply
		if code != want || stderr.Len() != 0 || json.Unmarshal(stdout.Bytes(), &result) != nil {
			t.Fatal(args, code, stderr.String(), stdout.String())
		}
		return result
	}
	command(3, "projects", "list")
	command(2, "run", "--workers", "0")
	command(2, "run", "--yaml", "bad")
	command(2, "drafts", "submit", "--file", w.path())
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true, Draft: true})
	if row := command(0, "cases", "list", "--search", "新增"); row["total"] != float64(1) {
		t.Fatal("CLI search", row)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	server := workbenchServer(client)
	st, ct := mcp.NewInMemoryTransports()
	session, err := server.Connect(ctx, st, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	consumer := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	conn, err := consumer.Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	list, err := conn.ListTools(ctx, nil)
	if err != nil || len(list.Tools) != len(toolNames) {
		t.Fatal("incomplete MCP tool list", err)
	}
	for _, name := range toolNames {
		if !slices.ContainsFunc(list.Tools, func(tool *mcp.Tool) bool { return name == tool.Name }) {
			t.Fatal("missing tool " + name)
		}
	}
	call := func(name string, args any, wantErr bool) *mcp.CallToolResult {
		t.Helper()
		result, e := conn.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
		if e != nil || result.IsError != wantErr {
			t.Fatal(name, e, result)
		}
		return result
	}
	call("get_environment", map[string]any{}, false)
	call("list_cases", map[string]any{"projectId": "default"}, false)
	call("run_tests", map[string]any{"caseIds": []string{"todo-add"}}, true)
	d := map[string]any{"name": "test", "mode": "ai", "projectId": "default", "url": "https://example.test", "steps": "填写", "expected": "成功"}
	call("submit_draft", map[string]any{"drafts": []any{d}}, false)
	if w.board().Pending != 1 || len(w.Library().Cases) != 5 {
		t.Fatal("MCP draft not gated")
	}
	// Invalid arguments are MCP tool errors, not transport errors. Use a
	// permitted operation so a later permission check cannot hide a bad schema.
	call("list_cases", map[string]any{"command": "unexpected"}, true)
	call("submit_draft", map[string]any{"drafts": []any{map[string]any{
		"name": "test", "mode": "ai", "projectId": "default", "url": "https://example.test",
		"steps": "填写", "expected": "成功", "password": "unsupported",
	}}}, true)
	if w.board().Pending != 1 {
		t.Fatal("invalid MCP arguments reached the draft store")
	}
}
func TestConcurrentAgentRequestID(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true, Run: true, Script: true})
	w.root = t.TempDir() // fail before starting any external process
	c, err := w.SaveCase(TestCase{Name: "test", Mode: "script", Script: "await page.title()", URL: "http://example.test", ProjectID: "default"})
	if err != nil {
		t.Fatal(err)
	}
	in := agentInput{Op: "run_tests", RequestID: "unique", CaseIDs: []string{c.ID}, Headless: true}
	var group sync.WaitGroup
	ids := make(chan string, 8)
	for i := range 8 {
		group.Go(func() {
			reply, e := w.agent([]string{"cli", "mcp"}[i%2], in)
			if e != nil {
				t.Error(e)
				return
			}
			ids <- reply["runId"].(string)
		})
	}
	group.Wait()
	close(ids)
	first := <-ids
	for id := range ids {
		if id != first {
			t.Fatal("duplicate request created another batch")
		}
	}
	waitFor(t, func() bool { return len(w.board().Active) == 0 })
	in.CaseIDs = []string{"todo-add"}
	if _, e := w.agent("cli", in); !errors.Is(e, errConflict) {
		t.Fatal("reused requestId with different inputs", e)
	}
	if rows, _ := w.History(); len(rows) != 1 {
		t.Fatal("extra runs", len(rows))
	}
}
