package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestSharedDataAndVersions(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	step, err := d.SaveSharedStep(SharedStep{Name: "选择", Kind: "ai", Body: "点击搜索\n输入 {{data.keyword}}"})
	if err != nil {
		t.Fatal(err)
	}
	row := TestCase{Mode: "ai", Name: "搜索", ProjectID: "default", URL: "https://before.example.com", Steps: "{{step:" + step.ID + "}}", Expected: "出现 {{data.keyword}}", Data: `[{"keyword":"apple"},{"keyword":"lemon"}]`}
	row, err = d.SaveCase(row)
	if err != nil {
		t.Fatal(err)
	}
	if d.DeleteSharedStep(step.ID) == nil {
		t.Fatal("removed in-use step")
	}
	opts := launchOptions{IDs: []string{row.ID}, Browser: "headless", Source: "e2e", Workers: 2}
	plan, err := w.prepareLaunch(w.Library(), &opts)
	if err != nil || len(plan.cases) != 2 || plan.cases[0].Steps != "点击搜索\n输入 apple" || plan.cases[1].Expected != "出现 lemon" {
		t.Fatal(plan, err)
	}
	row.Data = `[{"keyword":"lemon"},{"keyword":"apple"}]`
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	p2, err := w.prepareLaunch(w.Library(), &opts)
	if err != nil || plan.preview.Cases[0].ID != p2.preview.Cases[1].ID || plan.preview.Cases[0].Version != p2.preview.Cases[1].Version {
		t.Fatal(p2, err)
	}
	versions, err := d.CaseVersions(row.ID)
	if err != nil || len(versions) != 1 || !strings.HasPrefix(versions[0].Case.Data, `[{"keyword":"apple"`) || versions[0].Case.HasLogin {
		t.Fatal(versions, err)
	}
	lib, err := d.Library()
	if err != nil || lib.Versions != nil || lib.Cases[0].Steps != row.Steps {
		t.Fatal(err)
	}
	step.Body = "换一个操作"
	if _, err = d.SaveSharedStep(step); err != nil {
		t.Fatal(err)
	}
	p3, err := w.prepareLaunch(w.Library(), &opts)
	if err != nil || p3.preview.Cases[0].Version == p2.preview.Cases[0].Version {
		t.Fatal(p3, err)
	}
	row.Data = `[{"unknown":1}]`
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	if _, err = w.prepareLaunch(w.Library(), &opts); err == nil {
		t.Fatal("missing column")
	}
	if err = d.DeleteCase(row.ID); err != nil || len(w.versions(row.ID)) > 0 {
		t.Fatal(err)
	}
	if err = d.DeleteSharedStep(step.ID); err != nil {
		t.Fatal(err)
	}
}
func TestDrivenIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("enable browser integration")
	}
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) { fmt.Fprint(out, "<title>one</title>") }))
	defer server.Close()
	step, err := d.SaveSharedStep(SharedStep{Name: "标题", Kind: "script", Body: "await expect(page).toHaveTitle(data.title,{timeout:300})"})
	if err != nil {
		t.Fatal(err)
	}
	c, err := d.SaveCase(TestCase{URL: server.URL, Mode: "script", Name: "标题", Script: "// {{step:" + step.ID + "}}", Data: `[{"title":"one"},{"title":"two"}]`})
	if err != nil {
		t.Fatal(err)
	}
	yaml, err := d.SaveCase(TestCase{URL: server.URL, Mode: "yaml", Name: "YAML 诊断", YAML: `tasks: [{name: "检查", flow: [{sleep: 20}, {javascript: "throw new Error('business 429')"}]}]`})
	if err != nil {
		t.Fatal(err)
	}
	if err = d.SaveRunSettings(RunSettings{Video: "failed", Workers: 2}); err != nil {
		t.Fatal(err)
	}
	task, err := w.launchWith(launchOptions{IDs: []string{c.ID, yaml.ID}, Source: "desktop", Workers: 2, Browser: "headless"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	r, err := d.RunDetail(task.run.ID)
	if err != nil || len(r.Cases) != 3 {
		t.Fatal(r, err)
	}
	if r.Cases[0].Status != "passed" || r.Cases[1].FailureKind != "断言" || r.Cases[0].Video != "" || r.Cases[1].Video == "" || r.Cases[2].FailureKind != "脚本" || r.Cases[2].FailedStep != 3 {
		t.Fatalf("bad outcomes %+v", r.Cases)
	}
	req := LaunchRequest{RetryID: r.ID, CaseIDs: []string{r.Cases[1].ID}}
	p, err := d.PreviewRun(req)
	if err != nil || len(p.Cases) != 1 || p.Cases[0].ID != r.Cases[1].ID || p.Cases[0].Changed {
		t.Fatal(p, err)
	}
	c.Data = `[{"title":"changed"}]`
	if _, err = d.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	if _, err = d.PreviewRun(req); err == nil {
		t.Fatal("silently ran a different data row")
	}
}

func TestUnsafeDataIDs(t *testing.T) {
	for _, id := range []string{"1234567890123456789", "1234567890123456790", "-9007199254740992", "9.1e18"} {
		if _, err := dataRows(`[{"id":` + id + `}]`); err == nil || !strings.Contains(err.Error(), "安全整数") {
			t.Errorf("unsafe ID was accepted %s: %v", id, err)
		}
	}
	rows, err := dataRows(`[{"id":"1234567890123456789"},{"id":"1234567890123456790"},{"id":9007199254740991}]`)
	if err != nil || digest(rows[0]) == digest(rows[1]) {
		t.Fatal(rows, err)
	}
}
