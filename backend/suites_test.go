package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestSuiteAndEnvironment(t *testing.T) {
	w := newTestAppWithStubRunner(t)
	d := &Desktop{client: &localClient{direct: w}}
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "预发布", Mappings: []SiteMapping{{"https://DEMO.playwright.dev:443/", "https://preview.example:8090"}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{"https://foo/bar", "https://foo?a=1", "https://foo#hash", "http://name@site", "ftp://foo", "https://a:70000"} {
		if _, e := siteOrigin(raw); e == nil {
			t.Fatal(raw)
		}
	}
	if _, e := d.SaveEnvironment(SiteEnvironment{Name: "重复", Mappings: []SiteMapping{{"https://foo:443/", "https://a"}, {"https://Foo", "https://b"}}}); e == nil {
		t.Fatal("accepted duplicate origin")
	}
	c := w.Library().Cases[0]
	c.Mode = "script"
	c.URL = "https://demo.playwright.dev/a%2Fb/a%20b?x=2&x=%3D#foo%20bar"
	c, err = d.SaveCase(c)
	if err != nil {
		t.Fatal(err)
	}
	other := w.Library().Cases[3]
	other.Mode = "script"
	other, err = d.SaveCase(other)
	if err != nil {
		t.Fatal(err)
	}
	group, err := d.SaveProject(Project{Name: "另一组"}, "")
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{other.ID, c.ID}
	suite, err := d.SaveSuite(Suite{Name: "回归", CaseIDs: ids, Workers: 8, Browser: "headless", EnvironmentID: env.ID})
	if err != nil {
		t.Fatal(err)
	}
	if err = d.MoveCases([]string{other.ID}, group.ID); err != nil {
		t.Fatal(err)
	}
	if err = d.DeleteEnvironment(env.ID); err == nil {
		t.Fatal("removed default")
	}
	req := LaunchRequest{SuiteID: suite.ID}
	preview, err := d.PreviewRun(req)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Workers != 2 || preview.Cases[0].ID != other.ID || preview.Cases[1].URL != "https://preview.example:8090/a%2Fb/a%20b?x=2&x=%3D#foo%20bar" || len(preview.Unmapped) != 1 || w.Library().Cases[0] != c {
		t.Fatal(preview)
	}
	req.PreviewKey = preview.PreviewKey
	if _, err = d.StartRun(req); err == nil || !strings.Contains(err.Error(), "保留原址") {
		t.Fatal(err)
	}
	req.KeepOrigins = preview.Unmapped
	c.Name = "改过"
	if _, err = d.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	if _, err = d.StartRun(req); err == nil || !strings.Contains(err.Error(), "变更") {
		t.Fatal(err)
	}
	if _, err = d.SaveCaseWithLogin(c, LoginChange{Username: "test", Password: "local", Target: c.URL}); err != nil {
		t.Fatal(err)
	}
	p, err := d.PreviewRun(req)
	if err != nil || !strings.Contains(p.Cases[1].Issue, "账号") {
		t.Fatal(p, err)
	}
	req.PreviewKey = p.PreviewKey
	if _, err = d.StartRun(req); err == nil {
		t.Fatal("cross-origin login")
	}
	reload, err := newWorkbench(w.root, w.home, w.store)
	if err != nil || !slices.Equal(reload.Library().Suites[0].CaseIDs, ids) {
		t.Fatal(err)
	}
	if err = d.DeleteCase(c.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = d.PreviewRun(req); err == nil || len(w.Library().Suites[0].CaseIDs) != 2 {
		t.Fatal("silently dropped deleted case")
	}
}

func TestIsolatedBaselines(t *testing.T) {
	mk := func(origin, id string, at int64) Run {
		return Run{ID: id, Started: at, Status: "passed", Browser: "headed", Cases: []CaseResult{{ID: "same", Origin: origin, Status: "passed", Mode: "ai"}}}
	}
	cur := mk("https://one", "new", 4)
	cur.Model = "next"
	cur.Cases[0].Status = "failed"
	h := []Run{mk("", "legacy", 3), mk("https://two", "other", 2), mk("https://one", "original", 1)}
	f := analyze(cur, h, "")[0]
	if f.LastPassedID != "original" || !f.ModelChanged || f.Change != "新增失败" {
		t.Fatal(f)
	}
	if f := analyze(cur, h, "other")[0]; f.Change != "无可比记录" {
		t.Fatal(f)
	}
	for _, msg := range []string{"expected: 429", "expect(403)"} {
		if kind, _ := classify(CaseResult{Mode: "script", Status: "failed", Error: msg}, "模型"); kind != "断言" {
			t.Fatal(kind)
		}
	}
}

func TestSuiteFailureIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("enable browser integration")
	}
	w := newTestApp(t)
	d := &Desktop{client: &localClient{direct: w}}
	if err := d.SaveRunSettings(RunSettings{Workers: 2, Video: "failed"}); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) { fmt.Fprint(out, "<title>403</title>") }))
	defer server.Close()
	const src = "https://before.invalid"
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "本机", Mappings: []SiteMapping{{src, server.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	row, err := d.SaveCase(TestCase{Name: "业务状态", URL: src + "/order?x=2#state", Mode: "script", Script: `await expect(page).toHaveURL(/order\?x=2#state/)
await expect(page).toHaveTitle('200',{timeout:250})`})
	if err != nil {
		t.Fatal(err)
	}
	yaml, err := d.SaveCase(TestCase{Name: "本地 YAML", URL: src, Mode: "yaml", YAML: "web: {url: 'https://before.invalid/pay'}\ntasks: [{flow: [{sleep: 10}]}]"})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "冒烟", Browser: "headless", Workers: 2, CaseIDs: []string{row.ID, yaml.ID}, EnvironmentID: env.ID})
	if err != nil {
		t.Fatal(err)
	}
	req := LaunchRequest{SuiteID: suite.ID}
	preview, err := d.PreviewRun(req)
	if err != nil {
		t.Fatal(err)
	}
	req.PreviewKey = preview.PreviewKey
	run, err := d.StartRun(req)
	if err != nil {
		t.Fatal(err)
	}
	w.runMu.Lock()
	done := w.tasks[0].done
	w.runMu.Unlock()
	waitTask(t, done)
	r, err := d.RunDetail(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	c := r.Cases[0]
	t.Logf("%+v", c)
	if c.Status != "failed" || c.FailureKind != "断言" || c.FailedStep != 3 || c.Steps[2].Status != "failed" || c.Steps[2].Duration <= 0 || c.Steps[2].Error == "" || c.Origin != server.URL || r.Cases[1].Status != "passed" || r.Cases[1].Origin != server.URL {
		t.Fatal(r)
	}
	if r.VideoPolicy != "failed" || c.Video == "" || c.VideoStarted == 0 || r.Cases[1].Video != "" || !r.Cases[1].Screenshot {
		t.Fatal("expected only the failure to retain its video, with screenshots preserved")
	}
	if _, err = w.artifact(r.ID, "video", 0); err != nil {
		t.Fatal(err)
	}
	if _, err = w.artifact(r.ID, "video", 1); err == nil {
		t.Fatal("video of passed case retained")
	}
	env.Mappings[0].To = "https://another.invalid"
	if _, err = d.SaveEnvironment(env); err != nil {
		t.Fatal(err)
	}
	row.Script = "await expect(page).toHaveTitle('403')"
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	retry, err := d.PreviewRun(LaunchRequest{RetryID: r.ID})
	if err != nil || !retry.Cases[0].Changed || len(retry.Cases) != 1 || !strings.HasPrefix(retry.Cases[0].URL, server.URL) {
		t.Fatal(retry, err)
	}
	if err = d.SaveRunSettings(RunSettings{Workers: 2, Video: "off"}); err != nil {
		t.Fatal(err)
	}
	req = LaunchRequest{RetryID: r.ID, PreviewKey: retry.PreviewKey}
	if _, err = d.StartRun(req); err == nil || !strings.Contains(err.Error(), "变更") {
		t.Fatal("stale recording policy accepted", err)
	}
	plan, err := d.PreviewRun(req)
	if err != nil {
		t.Fatal(err)
	}
	req.PreviewKey = plan.PreviewKey
	options, err := w.requestOptions(req)
	if err != nil {
		t.Fatal(err)
	}
	task, err := w.launchWith(options, nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	item := task.run.Cases[0]
	if task.run.VideoPolicy != "off" || item.Status != "passed" || item.Video != "" || item.VideoStarted != 0 || !item.Screenshot || item.Origin != server.URL {
		t.Fatal("retry changed target or captured video while recording was off", item)
	}
	if err = filepath.WalkDir(task.dir, func(path string, entry os.DirEntry, err error) error {
		if filepath.Ext(path) == ".mp4" || filepath.Ext(path) == ".webm" {
			t.Error("unexpected recording", entry.Name())
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

func TestLegacyRetryConfirmsCurrentOrigin(t *testing.T) {
	w := newTestAppWithStubRunner(t)
	d := Desktop{client: &localClient{direct: w}}
	row, err := d.SaveCase(TestCase{Name: "old", URL: "https://server.example/test", Mode: "script", Script: "return"})
	if err != nil {
		t.Fatal(err)
	}
	old := Run{ID: "legacy", Status: "failed", Browser: "headless", Cases: []CaseResult{{ID: row.ID, Status: "failed", Mode: "script"}}}
	saveTestRun(t, w, old)
	request := LaunchRequest{RetryID: old.ID}
	p, err := d.PreviewRun(request)
	if err != nil || len(p.Unmapped) != 1 || p.Unmapped[0] != "https://server.example" || !p.Cases[0].UnknownOrigin {
		t.Fatal(p, err)
	}
	request.PreviewKey = p.PreviewKey
	if _, err = d.StartRun(request); err == nil || !strings.Contains(err.Error(), "保留原址") {
		t.Fatal("missing explicit confirmation", err)
	}
	request.KeepOrigins = p.Unmapped
	opts, err := w.requestOptions(request)
	if err != nil || p.check(opts) != nil {
		t.Fatal("failed to confirm current site", err)
	}
}
func TestOriginsAndCrossProjectTargets(t *testing.T) {
	for _, suffix := range []string{"", "?", "#", "?#", "/a%2Fb?x=10&x=20#anchor", "/中文?x=%2F#", "//second.example/path"} {
		target, err := replaceOrigin("https://old.example"+suffix, "http://[::1]:8123/")
		if err != nil || target != "http://[::1]:8123"+suffix {
			t.Fatal(suffix, target, err)
		}
	}
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	r1, err := d.SaveCase(TestCase{Name: "AI", Mode: "ai", URL: "https://a.example/a#b", Steps: "查看页面", Expected: "加载完成"})
	if err != nil {
		t.Fatal(err)
	}
	r2, err := d.SaveCase(TestCase{Name: "YAML", Mode: "yaml", URL: "https://a.example/wrong", YAML: `web: {url: "https://b.example/x?lang=zh"}
tasks: [{flow: [{sleep: 1}]}]`, Data: `[{"n":1}]`})
	if err != nil {
		t.Fatal(err)
	}
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "QA", Mappings: []SiteMapping{{"https://a.example", "https://a.qa"}, {"https://b.example", "https://b.qa:333"}}})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "fixed", CaseIDs: []string{r1.ID, r2.ID}, EnvironmentID: env.ID, Browser: "headless", Workers: 2})
	if err != nil {
		t.Fatal(err)
	}
	p, err := d.PreviewRun(LaunchRequest{SuiteID: suite.ID})
	if err != nil || len(p.Cases) != 2 || len(p.Unmapped) != 0 || p.Cases[0].URL != "https://a.qa/a#b" || p.Cases[1].URL != "https://b.qa:333/x?lang=zh" {
		t.Fatal(p, err)
	}
	p, err = d.PreviewRun(LaunchRequest{SuiteID: suite.ID, EnvironmentID: "original"})
	if err != nil || p.Cases[0].URL != r1.URL || p.Cases[1].URL != r2.URL || p.Environment != "" {
		t.Fatal(p, err)
	}
}

// Provider names in the report are public. Detect a changed connection
// even when both endpoints use the same model ID, without reading keys.
func TestRetryComparesProviderAndChecksReadiness(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	row, err := d.SaveCase(TestCase{Name: "提示", Mode: "ai", URL: "https://one.example/order", Steps: "查看订单", Expected: "已付款"})
	if err != nil {
		t.Fatal(err)
	}
	provider, err := d.SaveProvider(mockProvider("https://one.example/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.SelectModel(provider.ID + ":" + provider.Models[0].ID); err != nil {
		t.Fatal(err)
	}
	p, err := d.PreviewRun(LaunchRequest{CaseIDs: []string{row.ID}, Workers: 1, Browser: "headless"})
	if err != nil || p.ModelKey == "" || p.ModelIssue != "" || p.Model != provider.Models[0].ID {
		t.Fatal(p, err)
	}
	before := Run{ID: "first", Started: 1, Status: "failed", Browser: p.Browser, Workers: 1, Model: p.Model, ModelKey: p.ModelKey, Cases: []CaseResult{{ID: row.ID, Mode: "ai", Origin: p.Cases[0].Source, SourceOrigin: p.Cases[0].Source, Version: p.Cases[0].Version, Status: "failed", UsesAI: true}}}
	saveTestRun(t, w, before)
	in := LaunchRequest{RetryID: before.ID}
	initial, err := d.PreviewRun(in)
	if err != nil || initial.ModelChanged || initial.Cases[0].Changed {
		t.Fatal(initial, err)
	}
	provider.BaseURL = "https://two.example/v1"
	if _, err = d.SaveProvider(provider, demoKey); err != nil {
		t.Fatal(err)
	}
	// A preview must not access Keychain. Missing credentials are checked on launch.
	if err = w.store.Delete(provider.account()); err != nil {
		t.Fatal(err)
	}
	changed, err := d.PreviewRun(in)
	if err != nil || changed.Model != initial.Model || !changed.ModelChanged || changed.PreviewKey == initial.PreviewKey || changed.Cases[0].Changed {
		t.Fatal(changed, err)
	}
	if err = changed.check(launchOptions{PreviewKey: initial.PreviewKey}); err == nil {
		t.Fatal("provider change did not invalidate preview")
	}
	after := before
	after.ID, after.Started, after.ModelKey = "next", 2, changed.ModelKey
	finding := analyze(after, []Run{before}, "")[0]
	if !finding.ModelChanged || finding.Changed || finding.Change != "持续失败" {
		t.Fatal(finding)
	}
	before.ModelKey = ""
	if analyze(after, []Run{before}, "")[0].ModelChanged {
		t.Fatal("guessed provider for legacy record")
	}
	if err = w.SelectModel("env"); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	missing, err := d.PreviewRun(in)
	if err != nil || missing.ModelIssue == "" || missing.check(launchOptions{PreviewKey: missing.PreviewKey}) == nil {
		t.Fatal("missing model should block confirmation", err)
	}
}
