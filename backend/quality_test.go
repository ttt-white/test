package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestQualityMetrics(t *testing.T) {
	var runs []Run
	for i := 20; i > 0; i-- {
		c := CaseResult{ID: "web", Name: "用例", Mode: "script", Version: "one", Tags: "smoke,订单", Owner: "QA", Status: "passed", Duration: int64(i * 10), Origin: "https://app.example"}
		r := Run{ID: fmt.Sprint(i), Started: int64(i), Browser: "headless", Status: "passed"}
		if i == 15 {
			r.ParentID = "14"
		}
		if i >= 19 || i == 14 {
			c.Status = "failed"
			c.FailureKind = "断言"
			r.Status = "failed"
		}
		r.Cases = []CaseResult{c}
		runs = append(runs, r)
	}
	runs = append(runs, Run{Status: "canceled", Cases: []CaseResult{{Mode: "api", ID: "api", Status: "skipped"}}})
	p := qualityStats(runs, Workspace{}, QualityQuery{}, 0)
	if p.Total != 2 || p.Summary.Failed != 3 || p.Summary.Passed != 17 || p.Summary.Other != 1 || p.Summary.Recovered != 1 || p.Summary.P50 != 100 || p.Summary.P95 != 190 || p.Summary.Max != 200 || p.Rows[0].Streak != 2 || len(p.Failures) != 1 || p.Failures[0].Name != "断言" {
		t.Fatal(p)
	}
	if p := qualityStats(runs, Workspace{}, QualityQuery{Tag: "订单", Owner: "qa", Failure: "断言"}, 17); p.Total != 1 || p.Summary.Samples != 2 {
		t.Fatal(p)
	}
	if p := qualityStats(runs, Workspace{}, QualityQuery{Owner: "other"}, 0); p.Total != 0 {
		t.Fatal(p)
	}
}
func TestCoverageCatalogAndDataRows(t *testing.T) {
	c := apiFixture("https://test.example/orders/{id}")
	c.ID = "case"
	c.Data = `[{"id":1},{"id":2}]`
	c.API.DataDriven = true
	c.API.Params = []APIParam{{In: "path", Name: "id", Value: "{{data.id}}"}}
	c.API.Assertions = []APIAssertion{{Kind: "exists", Path: "order"}}
	if e := c.validate(); e != nil {
		t.Fatal(e)
	}
	s := Workspace{Cases: []TestCase{c}}
	err := s.updateCatalog(APIImport{Catalog: &APICatalog{Name: "订单服务", Routes: []APIRoute{{"GET", c.URL}, {"POST", c.URL}, {"GET", "https://test.example/ignored?private=1"}}}})
	if err != nil {
		t.Fatal(err)
	}
	rows, err := s.expandRows(s.Cases, launchOptions{Browser: "api"})
	if err != nil {
		t.Fatal(err)
	}
	r := Run{ID: "run", Started: 2, Status: "passed", Cases: []CaseResult{{ID: "web", Capture: &APIFlowCapture{Calls: []ObservedCall{{Method: "GET", Path: "/orders/{param1}", Query: []string{"private"}}}, Count: 1}, Origin: "https://test.example"}}}
	for _, row := range rows {
		r.Cases = append(r.Cases, CaseResult{ID: row.ID, Version: row.Version, BaseID: c.ID, Mode: "api", Origin: "https://test.example", API: &APIStats{Status: 200, Elapsed: 42, URL: "private-url"}, Status: "passed"})
	}
	r = summarize(summarize(r))
	raw, _ := json.Marshal(r)
	if strings.Contains(string(raw), "private") || r.Cases[1].HTTPMS == nil || *r.Cases[1].HTTPMS != 42 {
		t.Fatal(string(raw))
	}
	check := func(want string) {
		t.Helper()
		data := coverageRows(s, []Run{r}, SiteEnvironment{})
		if len(data) != 2 || data[0].Cases != 0 || data[0].Observed || !data[1].Observed || !data[1].Business || data[1].Last != want {
			t.Fatal(data)
		}
	}
	check("passed")
	r.Cases[2].Status = "failed"
	check("failed")
	r.Cases = r.Cases[:2]
	check("")
	if data := coverageRows(s, []Run{r}, SiteEnvironment{ID: "other"}); data[1].Observed || data[1].Last != "" {
		t.Fatal(data)
	}
}

func TestQualityLatestDurationAndEnvironment(t *testing.T) {
	run := func(id, env string, ms int64) Run {
		return Run{ID: id, Status: "passed", Browser: "api", EnvironmentID: env, EnvironmentName: env, Cases: []CaseResult{{ID: "case", Name: "List", Origin: "https://shared.example", Mode: "api", Version: "same", Duration: ms, HTTPMS: &ms, Status: "passed"}}}
	}
	runs := []Run{run("new", "qa", 17), run("other", "stage", 200), run("old", "qa", 400)}
	stats := qualityStats(runs, Workspace{}, QualityQuery{}, 0)
	if stats.Total != 2 || stats.Rows[0].Samples != 2 || stats.Rows[0].LastMS != 17 || stats.Rows[0].Max != 400 || stats.Rows[0].RunID != "new" || stats.HTTP.LastMS != 17 || stats.HTTP.P50 != 200 {
		t.Fatal(stats)
	}
	if p := qualityStats(runs, Workspace{}, QualityQuery{EnvironmentID: "stage"}, 0); p.Total != 1 || p.HTTP.Samples != 1 || p.Summary.LastMS != 200 {
		t.Fatal(p)
	}
}
func TestStabilityDistinguishesEnvironmentsAtSameSite(t *testing.T) {
	var runs []Run
	for i, e := range []string{"qa", "stage", "qa"} {
		status := "passed"
		if e == "stage" {
			status = "failed"
		}
		runs = append(runs, Run{ID: fmt.Sprint(i), EnvironmentID: e, Status: status, Browser: "headless", Cases: []CaseResult{{ID: "c", Mode: "script", Version: "same", Origin: "https://shared.example", Status: status}}})
	}
	if p := aggregate(runs, Workspace{}, InsightQuery{Group: "flaky"}, 0); p.Total != 0 {
		t.Fatal(p)
	}
}
func TestCoverageCombinesEveryCurrentCaseAndRetry(t *testing.T) {
	const origin = "https://orders.example"
	a := apiFixture(origin + "/orders")
	a.ID = "a"
	b := apiFixture(a.URL)
	b.ID = "b"
	b.Name = "查询已取消的订单"
	s := Workspace{Cases: []TestCase{a, b}}
	result := func(c TestCase, status string) CaseResult {
		return CaseResult{ID: c.ID, Mode: "api", Origin: origin, Version: caseVersion(c), Status: status}
	}
	runs := []Run{
		{ID: "other", Started: 4, EnvironmentID: "stage", Status: "passed", Cases: []CaseResult{result(a, "passed"), result(b, "passed")}},
		{ID: "current", Started: 3, Status: "passed", Cases: []CaseResult{result(b, "passed")}},
		{ID: "prior", Started: 2, Status: "failed", Cases: []CaseResult{result(a, "failed"), result(b, "failed")}},
	}
	check := func(env, status, runID, caseID string) {
		t.Helper()
		rows := coverageRows(s, runs, SiteEnvironment{ID: env})
		if len(rows) != 1 || rows[0].Cases != 2 || rows[0].Last != status || rows[0].RunID != runID || rows[0].CaseID != caseID {
			t.Fatalf("environment %q, expected %s (%s, %s), got %+v", env, status, runID, caseID, rows)
		}
	}
	check("", "failed", "prior", "a")
	check("stage", "passed", "other", "a")
	runs = append([]Run{{ID: "retry", ParentID: "prior", Started: 5, Status: "passed", Cases: []CaseResult{result(a, "passed")}}}, runs...)
	check("", "passed", "retry", "a")
	s.Cases[1].API.Assertions = []APIAssertion{{Kind: "exists", Path: "order"}}
	check("", "", "", "")
	runs = append([]Run{{ID: "again", Started: 6, Status: "failed", Cases: []CaseResult{result(b, "failed")}}}, runs...)
	check("", "failed", "again", "b")
}

func TestQualitySkippedLatestKeepsMeasuredDuration(t *testing.T) {
	runs := []Run{
		{ID: "new", Started: 3, Status: "canceled", Cases: []CaseResult{{ID: "a", Status: "skipped"}, {ID: "b", Status: "interrupted", Duration: 900}}},
		{ID: "valid", Started: 2, Status: "passed", Cases: []CaseResult{{ID: "a", Status: "passed", Duration: 0}}},
		{ID: "old", Started: 1, Status: "failed", Cases: []CaseResult{{ID: "a", Status: "failed", Duration: 400}}},
	}
	p := qualityStats(runs, Workspace{}, QualityQuery{}, 0)
	if p.Summary.Other != 2 || p.Summary.Samples != 2 || p.Summary.LastMS != 0 || p.Summary.RunID != "valid" || p.Summary.Streak != 0 || p.Trend[0].RunID != "valid" {
		t.Fatal(p)
	}
	if len(p.Rows) != 2 || p.Rows[0].LastMS != 0 || p.Rows[0].RunID != "valid" || p.Rows[1].RunID != "new" || p.Rows[1].LastMS != -1 || p.Rows[1].Samples != 0 {
		t.Fatal(p.Rows)
	}
}

func TestCoverageScopesDocumentProjectAndMappedObservations(t *testing.T) {
	const src, target = "https://orders.example", "https://test.example"
	route := APIRoute{"GET", src + "/orders/{id}"}
	c := apiFixture(route.URL)
	c.ID, c.ProjectID, c.API.Document = "order", "child", "订单"
	c.API.Params = []APIParam{{Name: "id", In: "path", Value: "1"}}
	c.API.CheckContract = true
	s := Workspace{Projects: []Project{{ID: "p"}, {ID: "child", ParentID: "p"}, {ID: "other"}}, Cases: []TestCase{c}}
	for _, doc := range []APICatalog{{"订单", "p", []APIRoute{route}}, {"退单", "p", []APIRoute{route}}, {"订单", "other", []APIRoute{route}}, {"订单", "", []APIRoute{route}}} {
		if err := s.updateCatalog(APIImport{ProjectID: doc.ProjectID, Catalog: &doc}); err != nil {
			t.Fatal(err)
		}
	}
	env := SiteEnvironment{ID: "test", Mappings: []SiteMapping{{From: src, To: target}}}
	call := routeID("GET", target, "/orders/{param1}")
	runs := []Run{{ID: "mapped", Status: "passed", EnvironmentID: env.ID, Cases: []CaseResult{
		{ID: c.ID, Mode: "api", Version: caseVersion(c), Origin: target, Status: "passed", ProjectID: c.ProjectID},
		{ID: "web", Mode: "script", ProjectID: c.ProjectID, ObservedIDs: []string{call}},
	}}}
	rows := coverageRows(s, runs, env)
	if len(rows) != 4 {
		t.Fatal(rows)
	}
	for _, row := range rows {
		linked := row.Document == "订单" && row.ProjectID == "p"
		if (row.Cases == 1) != linked || (row.Last == "passed") != linked || row.Contract != linked || row.Observed != (row.ProjectID != "other") {
			t.Errorf("unexpected linkage: %+v", row)
		}
	}
	env.Mappings[0].To = "https://other.example"
	for _, row := range coverageRows(s, runs, env) {
		if row.Last != "" || row.Observed {
			t.Fatal(row)
		}
	}
}
