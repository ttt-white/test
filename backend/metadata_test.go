package main

import (
	"testing"
	"time"
)

func TestMetadataTransaction(t *testing.T) {
	w, d := apiDesktop(t)
	api, err := d.SaveCase(apiFixture("https://example.invalid/orders"))
	if err != nil {
		t.Fatal(err)
	}
	prev := w.Library()
	web := prev.Cases[1]
	edits := []MetadataEdit{{ID: api.ID, After: CaseMetadata{Owner: " owner ", Tags: "订单，冒烟 订单", Priority: "P1"}}, {ID: web.ID, After: CaseMetadata{Priority: "unknown"}}}
	if err = d.UpdateCaseMetadata(edits); err == nil || len(w.versions(api.ID)) != 0 {
		t.Fatal("partial edit", err)
	}
	edits[1].After.Priority = "P0"
	if err = d.UpdateCaseMetadata(edits); err != nil {
		t.Fatal(err)
	}
	next := w.Library()
	c := next.Cases[0]
	if c.Tags != "订单,冒烟" || c.Owner != "owner" || c.API != prev.Cases[0].API || next.Cases[1].Priority != "P0" || len(w.versions(api.ID)) != 1 || prev.Cases[0].Owner != "" {
		t.Fatal(next.Cases)
	}
	if err = d.UpdateCaseMetadata(edits); err == nil {
		t.Fatal("stale update")
	}
	p, err := d.Search(SearchQuery{Query: "owner P1 冒烟", Kind: "case"})
	if err != nil || p.Total != 1 || p.Hits[0].CaseID != api.ID {
		t.Fatal(p, err)
	}
}
func TestMonthlyTokenReminder(t *testing.T) {
	now := time.Date(2026, time.December, 1, 0, 1, 0, 0, time.FixedZone("fixture", 8*3600))
	r := Run{Status: "passed", Started: now.UnixMilli(), Cases: []CaseResult{{Mode: "ai", Status: "passed", Tokens: 90}, {Mode: "ai", Status: "failed", Tokens: 30}, {Mode: "ai", Status: "passed"}, {Mode: "ai", Status: "skipped"}, {Mode: "script", Status: "passed"}}}
	early := r
	early.Started = now.Add(-time.Minute - time.Millisecond).UnixMilli()
	rows := []Run{r, early}
	budget := monthlyUsage(rows, 100, now)
	if monthlyUsage(rows, 0, now) != nil || budget.Used != 120 || budget.Limit != 100 || budget.Missing != 1 {
		t.Fatal(budget)
	}
	summary := aggregate(rows, Workspace{}, InsightQuery{Group: "case"}, now.UnixMilli()).Summary
	if summary.MeteredPassed != 1 || summary.Metered != 2 || summary.Tokens != 120 || summary.Executions != 3 {
		t.Fatal(summary)
	}
	w, d := apiDesktop(t)
	if d.SaveRunSettings(RunSettings{Workers: 1, Video: "all", MonthlyTokens: -1}) == nil {
		t.Fatal("negative threshold")
	}
	if err := d.SaveRunSettings(RunSettings{Workers: 1, Video: "all", MonthlyTokens: 100}); err != nil {
		t.Fatal(err)
	}
	q := LaunchRequest{CaseIDs: []string{w.Library().Cases[0].ID}, Workers: 1, Browser: "headless"}
	p, err := d.PreviewRun(q)
	if err != nil || p.Budget == nil || p.Budget.Limit != 100 || w.Library().assetBackup().Settings.MonthlyTokens != 100 {
		t.Fatal(p, err)
	}
	opts, _ := w.requestOptions(q)
	plan, err := w.prepareLaunch(w.Library(), &opts)
	if err != nil || plan.preview.PreviewKey != p.PreviewKey {
		t.Fatal("budget changed launch identity", err)
	}
}
