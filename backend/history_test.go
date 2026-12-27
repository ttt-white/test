package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestHistoryPagesAndCache(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	empty, err := d.HistoryPage(HistoryQuery{})
	if err != nil || empty.Rows == nil || empty.Total != 0 {
		t.Fatal(empty, err)
	}
	const total = 1000
	for i := 0; i < total; i++ {
		r := Run{ID: fmt.Sprintf("r%d", i), Started: int64(total - i), Status: "failed", Browser: "headless", SuiteID: "fixed", Replay: true, Error: "batch message", Cases: []CaseResult{{ID: "a", Status: "failed", Mode: "ai", Origin: "https://example.org", Error: "test message", Steps: []Step{{At: 12, Text: "failedStep", Status: "failed"}}}}}
		if i == 0 {
			r.ParentID = "r1"
		}
		if i == 98 {
			r.Cases = append(r.Cases, CaseResult{ID: "b", Mode: "ai", Origin: "https://example.org", Status: "passed", Generated: true})
		}
		if i == 99 {
			r.Cases[0].Origin = "https://different.example.org"
		}
		saveTestRun(t, w, r)
	}
	p, err := d.HistoryPage(HistoryQuery{Refresh: true, Anchor: "r98"})
	if err != nil || p.Offset != 90 || len(p.Rows) != 30 || p.Total != total || p.Rows[8].ID != "r98" {
		t.Fatalf("page offset %d total %d len %d error %v", p.Offset, p.Total, len(p.Rows), err)
	}
	r := p.Rows[8]
	if r.Error != "" || r.Cases[0].Error != "" || len(r.Cases[0].Steps) != 0 {
		t.Fatal("detail in summary")
	}
	if !r.HasError || runInfo(r, false)["notice"] == nil {
		t.Fatal("summary dropped the original batch warning for CLI and MCP")
	}
	detail, err := d.RunDetail("r98")
	if err != nil || detail.Cases[0].Steps[0].Text != "failedStep" || detail.Cases[1].Steps == nil || detail.Error == "" {
		t.Fatal(detail, err)
	}
	p, err = d.HistoryPage(HistoryQuery{BaselineFor: "r98", Offset: 5000})
	if err != nil || p.Total != 998 || p.Offset != 990 || len(p.Rows) != 8 {
		t.Fatal(p.Total, p.Offset, len(p.Rows), err)
	}
	recent, err := d.RecentResults()
	if err != nil || recent.LatestID != "r0" || len(recent.Suites) != 1 || recent.Suites[0].ID != "r1" || len(recent.Cases) != 2 || recent.Cases[1].ScriptRun != "r98" || recent.Cases[1].ScriptIndex != 1 {
		t.Fatal(recent, err)
	}
	path := filepath.Join(w.home, "runs", "r98", "summary.json")
	if !fileExists(path) {
		t.Fatal("missing persisted cache")
	}
	if err = os.WriteFile(path, []byte("bad cache"), 0600); err != nil {
		t.Fatal(err)
	}
	p, err = d.HistoryPage(HistoryQuery{Refresh: true, Anchor: "r98"})
	if err != nil || p.Rows[8].ID != "r98" {
		t.Fatal("cache fallback", err)
	}
	detail.Started = total + 1
	detail.ID = "latest"
	saveTestRun(t, w, detail)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Go(func() {
			for j := 0; j < 5; j++ {
				w.indexRun(detail)
				if page, err := w.historyPage(HistoryQuery{}); err != nil || page.Total != total+1 || page.Rows[0].ID != "latest" {
					t.Error("concurrent cache", err)
				}
			}
		})
	}
	wg.Wait()
}
func TestVideoCleanup(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	if err := d.SaveRunSettings(RunSettings{Workers: 0, Video: "all"}); err == nil {
		t.Fatal("invalid concurrency")
	}
	if err := d.SaveRunSettings(RunSettings{Workers: 2, Video: "failed"}); err != nil || w.board().Limit != 2 || w.Library().Video != "failed" {
		t.Fatal(err)
	}
	r := Run{ID: "recorded", Started: 10, Status: "failed", Report: true, Cases: []CaseResult{{ID: "a", Status: "passed", Video: "webm", Steps: []Step{{Text: "original"}}, Screenshot: true}, {ID: "b", Status: "failed", Video: "mp4"}, {ID: "link", Status: "passed", Video: "webm"}}}
	dir := saveTestRun(t, w, r)
	for _, name := range []string{"case-0.webm", "case-1.mp4", "case-0.png", "unrelated.mp4"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("0123"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(dir, "unrelated.mp4"), filepath.Join(dir, "case-2.webm")); err != nil {
		t.Fatal(err)
	}
	u, err := d.VideoUsage(10, true)
	if err != nil || u.Files != 2 || u.Bytes != 8 || u.Eligible != 0 {
		t.Fatal(u, err)
	}
	u, err = d.VideoUsage(11, true)
	if err != nil || u.Eligible != 1 || u.Reclaimable != 4 {
		t.Fatal(u, err)
	}
	if _, err = d.CleanVideos(11, true, "stale"); err == nil || !fileExists(filepath.Join(dir, "case-0.webm")) {
		t.Fatal("removed unconfirmed files")
	}
	u, err = d.CleanVideos(11, true, u.PreviewKey)
	if err != nil || u.Files != 1 || u.Eligible != 0 || u.Bytes != 4 {
		t.Fatal(u, err)
	}
	for _, name := range []string{"case-1.mp4", "unrelated.mp4", "case-0.png", "index.html", "result.json"} {
		if !fileExists(filepath.Join(dir, name)) {
			t.Fatal(name)
		}
	}
	detail, err := d.RunDetail(r.ID)
	if err != nil || detail.Cases[0].Video != "" || detail.Cases[1].Video != "mp4" || detail.Cases[0].Steps[0].Text != "original" {
		t.Fatal(detail, err)
	}
	p, err := d.HistoryPage(HistoryQuery{})
	if err != nil || p.Rows[0].Cases[0].Video != "" {
		t.Fatal(p, err)
	}
	u, err = d.VideoUsage(11, false)
	if err != nil {
		t.Fatal(err)
	}
	u, err = d.CleanVideos(11, false, u.PreviewKey)
	if err != nil || u.Files != 0 {
		t.Fatal(u, err)
	}
}
func TestInsights(t *testing.T) {
	rows := []Run{}
	for i, status := range []string{"passed", "failed", "passed", "failed", "passed", "failed", "passed"} {
		r := Run{ID: fmt.Sprint(i), Started: int64(8 - i), Status: status, Browser: "headless", Model: "alpha", Cases: []CaseResult{{ID: "a", Name: "a", ProjectID: "p", Origin: "https://a", Version: "v1", Mode: "ai", UsesAI: true, Tokens: 100, Replans: 2, Duration: 122, Status: status}}}
		switch i {
		case 3:
			r.Cases[0].Origin = "https://b"
		case 4:
			r.Cases[0].Version = "v2"
		case 5:
			r.Model = "beta"
		case 6:
			r.Cases[0].Mode = "script"
			r.Cases[0].Tokens = 0
			r.Cases[0].UsesAI = false
		}
		rows = append(rows, r)
	}
	s := Workspace{Projects: []Project{{ID: "p", Name: "项目"}}}
	flaky := aggregate(rows, s, InsightQuery{Group: "flaky"}, 0)
	if flaky.Total != 1 || flaky.Rows[0].Executions != 3 || flaky.Rows[0].Switches != 2 || flaky.Rows[0].Failed != 1 {
		t.Fatal(flaky)
	}
	byModel := aggregate(rows, s, InsightQuery{Group: "model"}, 0)
	if byModel.Total != 2 || byModel.Rows[0].Tokens != 500 || byModel.Rows[1].Replans != 2 || byModel.Summary.Duration != 6*122 {
		t.Fatal(byModel)
	}
	byProject := aggregate(rows, s, InsightQuery{Group: "project"}, 6)
	if byProject.Total != 1 || byProject.Rows[0].Name != "项目" || byProject.Summary.Tokens != 300 {
		t.Fatal(byProject)
	}
}

func TestRecentDataRowsAndCleanupChanges(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	r := Run{ID: "driven", Started: 10, Status: "failed", Cases: []CaseResult{{ID: "a~1", BaseID: "a", Status: "passed", Video: "webm"}, {ID: "a~2", BaseID: "a", Status: "failed"}, {ID: "yaml-path-abc", Status: "passed"}}}
	dir := saveTestRun(t, w, r)
	if err := os.WriteFile(filepath.Join(dir, "case-0.webm"), []byte("media"), 0600); err != nil {
		t.Fatal(err)
	}
	result, err := d.RecentResults()
	if err != nil || len(result.Cases) != 1 || result.Cases[0].Case.Status != "failed" {
		t.Fatal(result, err)
	}
	u, err := d.VideoUsage(30, true)
	if err != nil || u.Eligible != 1 {
		t.Fatal(u, err)
	}
	r.ID = "finished-later"
	r.Started = 20
	dir2 := saveTestRun(t, w, r)
	if err := os.WriteFile(filepath.Join(dir2, "case-0.webm"), []byte("other"), 0600); err != nil {
		t.Fatal(err)
	}
	w.indexRun(r)
	if _, err = d.CleanVideos(30, true, u.PreviewKey); err == nil || !fileExists(filepath.Join(dir, "case-0.webm")) || !fileExists(filepath.Join(dir2, "case-0.webm")) {
		t.Fatal("cleanup included a new batch", err)
	}
}

func TestSearchOpensWithSummariesAndKeepsFailureExcerpts(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true})
	for i := 0; i < 45; i++ {
		r := Run{ID: fmt.Sprintf("r%d", i), Started: int64(100 - i), Status: "failed", Browser: "headless", Cases: []CaseResult{{ID: "todo-add", ProjectID: "default", Name: "提交", Mode: "script", Status: "failed", Error: "expected: 200, received: 403 Bearer " + demoKey, Steps: []Step{{Text: "点击 单据"}, {Text: "验证 预期状态"}}}}}
		saveTestRun(t, w, r)
	}
	for _, agent := range []bool{false, true} {
		q := SearchQuery{Kind: "run", Offset: 30, Limit: 30}
		page, err := w.search(q, agent)
		if err != nil || page.Total != 45 || len(page.Hits) != 15 || page.Hits[0].RunID != "r30" {
			t.Fatal("wrong page", page, err)
		}
		h := page.Hits[0]
		if agent && (h.Field != "失败分类" || h.Snippet != "断言") || !agent && (h.Field != "失败原因" || h.Snippet != "expected: 200, received: 403 [已隐藏]") {
			t.Fatal("wrong visibility of excerpt", h)
		}
		index := w.searchIndex.docs[searchBucket{kind: "run", agent: agent, brief: true}]
		if len(index) != 45 || len(index[0].fields) > 0 || w.searchIndex.docs[searchBucket{kind: "run", agent: agent}] != nil {
			t.Fatal("empty query built a full-text index")
		}
		q.Query = "预期状态"
		detail, err := w.search(q, agent)
		if err != nil || (agent && detail.Total != 0) || (!agent && (detail.Total != 45 || detail.Hits[0].Step != 2)) {
			t.Fatal("step visibility", detail, err)
		}
	}
}
