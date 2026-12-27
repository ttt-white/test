package main

import (
	"errors"
	"strings"
	"testing"
)

func TestRepairIsReviewOnly(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	c, err := d.SaveCase(TestCase{Mode: "script", Name: "test", URL: "https://example.org", Script: "await page.title()", ProjectID: "default"})
	if err != nil {
		t.Fatal(err)
	}
	good := c.Script
	r := Run{ID: "prior", Started: 20, Status: "passed", Browser: "headless", Cases: []CaseResult{{ID: c.ID, Status: "passed", Mode: c.Mode, ProjectID: c.ProjectID, Version: caseVersion(c), Origin: c.URL}}}
	saveTestRun(t, w, r)
	c.Script = "await page.locator('bad').click()"
	if _, err = d.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	r.ID = "bad"
	r.Started = 30
	r.Status = "failed"
	item := &r.Cases[0]
	item.Status = "failed"
	item.FailureKind = "定位"
	item.Steps = []Step{{Text: "click", Status: "failed", Duration: 55}}
	item.FailedStep = 1
	item.Version = caseVersion(c)
	item.Error = "private-error"
	saveTestRun(t, w, r)
	p, err := d.SuggestRepair(r.ID, c.ID)
	if err != nil || p.Earlier != good || p.Changed || !strings.Contains(p.Advice, "第 1 步") || strings.Contains(p.Advice, "private-error") {
		t.Fatal(p, err)
	}
	if _, err = d.RepairDraft(r.ID, c.ID, p.BaseVersion, c.Script); err == nil {
		t.Fatal("unchanged draft")
	}
	if _, err = d.RepairDraft(r.ID, c.ID, "stale", good); err == nil {
		t.Fatal("stale base")
	}
	draft, err := d.RepairDraft(r.ID, c.ID, p.BaseVersion, good)
	if err != nil || draft.Source != "repair" || draft.Status != "pending" || draft.RepairCase != c.ID || w.Library().Cases[0].Script != c.Script || len(w.board().Active) > 0 {
		t.Fatal(draft, err)
	}
	c.Name = "changed"
	if _, err = d.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	if err = w.review([]ReviewItem{{ID: draft.ID, Case: draft.Case}}, "accept"); !errors.Is(err, errConflict) {
		t.Fatal(err)
	}
	p, err = d.SuggestRepair(r.ID, c.ID)
	if err != nil || !p.Changed {
		t.Fatal(p, err)
	}
	draft, err = d.RepairDraft(r.ID, c.ID, p.BaseVersion, good)
	if err != nil {
		t.Fatal(err)
	}
	if err = d.Review([]ReviewItem{{ID: draft.ID, Case: draft.Case}}, "accept"); err != nil || w.Library().Cases[0].Script != good || len(w.board().Active) > 0 {
		t.Fatal(err)
	}
}
