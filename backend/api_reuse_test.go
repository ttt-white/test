package main

import (
	"strings"
	"testing"
)

func TestAPIReviewFlowChanges(t *testing.T) {
	w, d := apiDesktop(t)
	call := ObservedCall{Method: "GET", Path: "/orders", Status: 200, Query: []string{"page"}}
	_, ref := flowFixture(t, w, "review", "https://orders.example", call)
	f, err := d.APIFlow(ref)
	if err != nil {
		t.Fatal(err)
	}
	f.Steps[0].Request.Params[0].Value = "3"
	if _, err = d.SaveAPIFlow(f); err != nil {
		t.Fatal(err)
	}
	r, err := w.findRun(ref.RunID)
	if err != nil {
		t.Fatal(err)
	}
	ref.RunID = "review2"
	r.ID = ref.RunID
	r.Started = 2
	r.Cases[0].Capture.Calls = []ObservedCall{{Method: "GET", Path: "/info", Status: 200}, call}
	r.Cases[0].Capture.Count = 2
	saveTestRun(t, w, r)
	w.invalidateSummaries()
	current, err := d.APIFlow(ref)
	if err != nil || len(current.Suggestions) != 1 || current.Suggestions[0].Index != 1 || current.Suggestions[0].Request.Params[0].Value != "3" || current.Steps[1].Request.Params[0].Value != "" {
		t.Fatal(current, err)
	}
	if out := matchFlowSteps(f.Steps, append(current.Steps, current.Steps[1])); len(out) > 0 {
		t.Fatal("ambiguous match", out)
	}
	current.Steps[1].Request = current.Suggestions[0].Request
	if _, err = d.SaveAPIFlow(current); err != nil {
		t.Fatal(err)
	}
	stored, err := d.APIFlow(ref)
	if err != nil || len(stored.Suggestions) != 0 || stored.Steps[1].Request.Params[0].Value != "3" {
		t.Fatal(stored, err)
	}
}
func TestScopeAPIValues(t *testing.T) {
	c := apiFixture("https://other.example/test")
	c.API.Params = []APIParam{{In: "query", Name: "id", Value: "{{flow.order}}"}}
	vars := map[string]any{"order": flowValue{"private", "https://orders.example"}}
	if _, err := bindAPI(c, "flow", vars); err == nil || strings.Contains(err.Error(), "private") {
		t.Fatal("cross-site value")
	}
	c.API.Params[0].Disabled = true
	if _, err := bindAPI(c, "flow", vars); err != nil {
		t.Fatal(err)
	}
}
