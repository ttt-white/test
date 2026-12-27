package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/rpc"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestSearchWorkspace(t *testing.T) {
	w := newTestApp(t)
	parent, err := w.SaveProject(Project{Name: "支付", ParentID: "default"}, "")
	if err != nil {
		t.Fatal(err)
	}
	child, err := w.SaveProject(Project{Name: "订单", ParentID: parent.ID}, "")
	if err != nil {
		t.Fatal(err)
	}
	row, err := w.SaveCase(TestCase{Mode: "script", ProjectID: child.ID, Name: "退款 Checkout", URL: "https://refund.test/checkout?token=" + demoKey, Script: strings.Repeat("// 测试内容中文\n", 160) + "await page.getByText('退款完成').click()", Steps: "隐藏的未使用操作"})
	if err != nil {
		t.Fatal(err)
	}
	grant := ProjectGrant{ProjectID: parent.ID, Read: true, Descendants: true, Draft: true}
	grantForTest(t, w, grant)
	drafts, err := w.submitDrafts("cli", []draftInput{{Name: "退回申请", ProjectID: child.ID, URL: row.URL, Mode: "ai", Steps: "草稿中操作", Expected: "成功"}})
	if err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 2, 8, 20, 21, 0, 0, time.Local).UnixMilli()
	r := Run{ID: "old", Browser: "ego", Started: when, Status: "failed", Model: "private-provider", Source: "cli", Cases: []CaseResult{{ID: row.ID, ProjectID: child.ID, Name: row.Name, Mode: row.Mode, Status: "failed", Error: "expect(page) 交易拒绝\nBearer " + demoKey, Steps: []Step{{Text: "打开 " + row.URL}, {Text: "点击 确认原路退回"}}}}}
	saveTestRun(t, w, r)
	r.ID = "recent"
	r.Started += 50
	saveTestRun(t, w, r)
	r.ID = "mixed"
	r.Started -= 10
	r.Cases = append(r.Cases, CaseResult{ID: "todo-add", ProjectID: "default", Name: "无权查询", Status: "passed"})
	saveTestRun(t, w, r)
	get := func(q SearchQuery, agent bool, want int) SearchPage {
		t.Helper()
		p, err := w.search(q, agent)
		if err != nil || p.Total != want || p.Hits == nil {
			t.Fatalf("search %q agent=%t wanted %d hits, got %+v error %v", q.Query, agent, want, p, err)
		}
		b, _ := json.Marshal(p)
		if bytes.Contains(b, []byte(demoKey)) {
			t.Fatal("secret in result")
		}
		return p
	}
	got := get(SearchQuery{Query: "checkout 2026-02-08 原路退回", ProjectID: parent.ID, Kind: "run", Limit: 1}, false, 3)
	if !got.HasMore || got.NextOffset != 1 || len(got.Hits) != 1 || got.Hits[0].RunID != "recent" || got.Hits[0].Step != 2 || got.Hits[0].Project != "默认项目 / 支付 / 订单" {
		t.Fatal(got)
	}
	get(SearchQuery{Query: "点击 失败 eGo cli", Kind: "run", ProjectID: parent.ID}, true, 2)
	get(SearchQuery{Query: "交易拒绝", Kind: "run", Status: "failed"}, false, 3)
	get(SearchQuery{Query: "无权查询"}, false, 1)
	get(SearchQuery{Query: "隐藏的未使用操作"}, false, 1)
	get(SearchQuery{Query: "草稿中操作"}, false, 1)
	get(SearchQuery{Query: "private-provider"}, false, 4)
	get(SearchQuery{Query: "退款", Status: "passed"}, false, 0)
	get(SearchQuery{Query: "断言", Status: "failed"}, true, 2)
	for _, forbidden := range []string{"交易拒绝", "原路退回", "无权查询", "默认项目", "private-provider", "草稿中操作", "隐藏的未使用操作", demoKey} {
		get(SearchQuery{Query: forbidden}, true, 0)
	}
	for _, agent := range []bool{true, false} {
		got = get(SearchQuery{Kind: "case", Query: "退款完成 refund.test"}, agent, 1)
		hit := got.Hits[0]
		if hit.Field != "Playwright" || !strings.Contains(hit.Snippet, "退款完成") || utf8.RuneCountInString(hit.Snippet) > 122 || !utf8.ValidString(hit.Snippet) {
			t.Fatal("bad snippet", hit)
		}
		got = get(SearchQuery{Query: "待审核", Kind: "draft"}, agent, 1)
		if got.Hits[0].DraftID != drafts[0].ID {
			t.Fatal("wrong draft", got)
		}
		get(SearchQuery{Query: "订单", Kind: "project"}, agent, 1)
	}
	p := get(SearchQuery{Kind: "run", Limit: 1, Offset: 1}, true, 2)
	if p.HasMore || p.Hits[0].RunID != "old" || p.Hits[0].Project != "支付 / 订单" {
		t.Fatal("bad paging or private ancestor", p)
	}
	if _, err := w.search(SearchQuery{ProjectID: "default"}, true); !errors.Is(err, errPermission) {
		t.Fatal("accepted hidden group")
	}
	// Permission changes must invalidate any searchable text and counts, including old results.
	grantForTest(t, w, grant, ProjectGrant{ProjectID: child.ID, Descendants: true})
	get(SearchQuery{Query: "退款"}, true, 0)
	get(SearchQuery{Query: "断言"}, true, 0)
	get(SearchQuery{Query: "交易拒绝"}, false, 3)
	grant.Draft = false
	grantForTest(t, w, grant)
	get(SearchQuery{Kind: "run"}, true, 2)
	get(SearchQuery{Kind: "draft"}, true, 0)
	if err := w.MoveCases([]string{row.ID}, "default"); err != nil {
		t.Fatal(err)
	}
	get(SearchQuery{Kind: "run"}, true, 0)
	get(SearchQuery{Kind: "case"}, true, 0)
	if _, err = w.agent("mcp", agentInput{Op: "search_workbench", Query: "private-query"}); err != nil {
		t.Fatal(err)
	}
	audit, _ := json.Marshal(w.auditEntries())
	if bytes.Contains(audit, []byte("private-query")) {
		t.Fatal("query in audit")
	}
	for _, q := range []SearchQuery{{Offset: -1}, {Limit: -1}, {Limit: 501}, {Kind: "private"}, {Status: "invisible"}, {Query: strings.Repeat("a ", 33)}, {Query: strings.Repeat("a", 1025)}} {
		if _, err = w.search(q, false); err == nil {
			t.Fatal("accepted invalid search arguments")
		}
	}
}
func TestSearchLiveResults(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true})
	run := Run{ID: "running-batch", Source: "mcp", Status: "running", Browser: "headless", Cases: []CaseResult{{ID: "todo-add", Name: "实时任务", Status: "running", ProjectID: "default"}}}
	job := &task{run: run}
	w.tasks = append(w.tasks, job)
	defer func() { w.tasks = nil }()
	search := func(want int) {
		t.Helper()
		p, err := w.search(SearchQuery{Kind: "run", Query: "无头 实时任务 点击"}, true)
		if err != nil || p.Total != want {
			t.Fatal(p, err)
		}
	}
	search(0)
	job.apply(event{Type: "step", Text: "点击 按钮"})
	search(1)
	job.run.Cases[0].Status = "passed"
	job.run.Status = "passed"
	job.run.Cases[0].Video = "mp4"
	job.run.Cases[0].Screenshot = true
	job.run.Replay = true
	saveTestRun(t, w, job.run)
	// Force a cold read while both representations are available. A result
	// published between taking the live snapshot and scanning disk counts once.
	w.revision.Add(1)
	search(1)
	w.tasks = nil
	w.revision.Add(1)
	search(1)
	for _, agent := range []bool{false, true} {
		p, err := w.search(SearchQuery{Kind: "run", Query: "录屏 截图 回放"}, agent)
		if err != nil || (!agent && p.Total != 1) || (agent && p.Total != 0) {
			t.Fatal("artifact metadata leaked or missing", p, err)
		}
	}
}

func TestSearchLibraryRefresh(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true})
	c := w.Library().Cases[0]
	check := func(want int) {
		t.Helper()
		for _, agent := range []bool{true, false} {
			page, err := w.search(SearchQuery{Kind: "case", Query: "新名称"}, agent)
			if err != nil || page.Total != want {
				t.Fatal(page, err)
			}
		}
	}
	check(0)
	c.Name = "新名称"
	if _, err := w.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	check(1)
	if err := w.DeleteCase(c.ID); err != nil {
		t.Fatal(err)
	}
	check(0)
}

func TestSearchDraftAfterMove(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true, Draft: true})
	drafts, err := w.submitDrafts("mcp", []draftInput{{Name: "跨组草稿", ProjectID: "default", URL: "https://example.test", Mode: "ai", Steps: "检查标题", Expected: "正确"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := w.review([]ReviewItem{{ID: drafts[0].ID, Case: drafts[0].Case}}, "accept"); err != nil {
		t.Fatal(err)
	}
	check := func(total int) {
		t.Helper()
		for _, op := range []string{"list_drafts", "search_workbench"} {
			got, err := w.agent("mcp", agentInput{Op: op, Kind: "draft", Query: "跨组草稿"})
			if err != nil || got["total"] != total {
				t.Fatal(op, got, err)
			}
		}
	}
	check(1)
	if err := w.MoveCases([]string{w.Library().Drafts[0].Case.ID}, ""); err != nil {
		t.Fatal(err)
	}
	check(0)
	if p, err := w.search(SearchQuery{Kind: "draft"}, false); err != nil || p.Total != 1 {
		t.Fatal("desktop lost access to original draft", p, err)
	}
}

func TestSearchLegacyHistory(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true})
	old := Run{ID: "legacy", Started: time.Date(2025, 12, 23, 13, 22, 0, 0, time.Local).UnixMilli(), Headless: true, Status: "passed", Cases: []CaseResult{{ID: "todo-add", Mode: "script", Name: "旧版待办", Status: "passed"}}}
	saveTestRun(t, w, old)
	ungrouped := old.snapshot()
	ungrouped.ID = "ungrouped"
	ungrouped.Cases[0].Version = "known-ungrouped"
	saveTestRun(t, w, ungrouped)
	q := SearchQuery{Query: "12/23 2025-12-23 Playwright 无头", Kind: "run", ProjectID: "default"}
	if got, err := w.search(q, false); err != nil || got.Total != 1 || got.Hits[0].RunID != old.ID {
		t.Fatal("missing legacy project match", got, err)
	}
	if got, err := w.search(q, true); err != nil || got.Total != 0 {
		t.Fatal("guessed a historical grant", got, err)
	}
}

func TestSearchDuringServiceUpgrade(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true, Draft: true})
	if _, err := w.submitDrafts("cli", []draftInput{{Name: "旧服务草稿", ProjectID: "default", URL: "https://example.test", Mode: "ai", Steps: "检查标题", Expected: "正确"}}); err != nil {
		t.Fatal(err)
	}
	saveTestRun(t, w, Run{ID: "first", Status: "passed", Cases: []CaseResult{{Name: "旧服务记录", ID: "todo-add", ProjectID: "default", Status: "passed"}}})
	srv := rpc.NewServer()
	if err := srv.RegisterName("Local", &workspaceService{w}); err != nil {
		t.Fatal(err)
	}
	left, right := net.Pipe()
	go srv.ServeConn(left)
	c := &localClient{home: w.home, client: rpc.NewClient(right)}
	defer c.close()
	c.legacy.Store(true)
	desktop := &Desktop{client: c, media: &Workbench{home: w.home}}
	page, err := desktop.Search(SearchQuery{Query: "旧服务"})
	if err != nil || page.Total != 2 {
		t.Fatal("desktop compatibility search failed", page, err)
	}
	if _, err := c.agentCall("mcp", agentInput{Op: "search_workbench", Query: "旧服务"}); !errors.Is(err, errServiceUpgrade) {
		t.Fatal("Agent must not use desktop fallback", err)
	}
	if _, err := localCall[Run](c, "start", desktopArgs{Options: launchOptions{Source: "e2e", CLIEnv: cliEnvironment{"MIDSCENE_MODEL_API_KEY": ""}}}); !errors.Is(err, errServiceUpgrade) {
		t.Fatal("old service would ignore model settings", err)
	}
}
func TestSearchPaginationAndLogOrder(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true})
	r := Run{ID: "batch", Status: "passed", Browser: "headless", Source: "mcp"}
	for i := range 130 {
		r.Cases = append(r.Cases, CaseResult{ID: fmt.Sprint(i), Name: "结算", ProjectID: "default", Status: "passed"})
	}
	r.Cases[3].Steps = []Step{{Text: "验证", At: 1, Order: 1}}
	r.Cases[0].Steps = []Step{{Text: "打开", At: 1, Order: 2}}
	if rows := logsFor(r); rows[0]["caseId"] != "3" || rows[1]["caseId"] != "0" {
		t.Fatal("parallel log ordering", rows)
	}
	saveTestRun(t, w, r)
	client := &localClient{direct: w}
	var buf bytes.Buffer
	if code := agentCLI(client, []string{"search", "结算", "--kind", "run", "--status", "passed", "--project", "default", "--offset", "127", "--limit", "10", "--json"}, &buf, &buf); code != 0 {
		t.Fatal(code, buf.String())
	}
	var page SearchPage
	if err := json.Unmarshal(buf.Bytes(), &page); err != nil || page.Total != 130 || page.HasMore || len(page.Hits) != 3 || page.Hits[0].CaseID != "127" {
		t.Fatal("CLI paging", page, err)
	}
}
