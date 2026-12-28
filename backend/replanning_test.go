package main

import (
	"encoding/json"
	"errors"
	"net"
	"net/rpc"
	"os"
	"strings"
	"testing"
)

func TestReplanningSettings(t *testing.T) {
	w, d := apiDesktop(t)
	if _, err := d.SaveProvider(mockProvider("http://127.0.0.1:1/v1"), demoKey); err != nil {
		t.Fatal(err)
	}
	if err := d.SelectModel("deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	q := LaunchRequest{Workers: 1, Browser: "headless", CaseIDs: []string{w.Library().Cases[0].ID}}
	in := LaunchRequest{Workers: 1, Browser: "headless", Trial: &PromptTrial{URL: "https://example.invalid", Steps: "点击", Expected: "确认"}}
	preview := func(q LaunchRequest, want string) RunPreview {
		t.Helper()
		p, err := d.PreviewRun(q)
		got := "auto"
		if p.ReplanningLimit != nil {
			got = planningValue(*p.ReplanningLimit)
		}
		if err != nil || got != want {
			t.Fatalf("limit=%s want=%s error=%v", got, want, err)
		}
		return p
	}
	settings := RunSettings{Video: "off", Workers: 1}
	save := func(limit *int64) {
		t.Helper()
		settings.ReplanningLimit = limit
		if err := d.SaveRunSettings(settings); err != nil {
			t.Fatal(err)
		}
	}
	save(nil)
	saved, trial := preview(q, "auto"), preview(in, "unlimited")
	for _, bad := range []int64{-1, 9007199254740992} {
		settings.ReplanningLimit = &bad
		in.Trial.ReplanningLimit = &bad
		if err := d.SaveRunSettings(settings); err == nil || w.Library().ReplanningLimit != nil {
			t.Fatal("accepted invalid setting", bad)
		}
		if _, err := d.PreviewRun(in); err == nil {
			t.Fatal("accepted invalid trial limit", bad)
		}
		b := w.Library().assetBackup()
		b.Settings = settings
		data, _ := json.Marshal(b)
		if _, err := d.PreviewBackup(string(data)); err == nil {
			t.Fatal("accepted invalid backup limit", bad)
		}
	}
	in.Trial.ReplanningLimit = nil
	save(new(int64(51)))
	if preview(q, "51").PreviewKey == saved.PreviewKey || preview(in, "51").PreviewKey == trial.PreviewKey {
		t.Fatal("limit did not invalidate preview")
	}
	reloaded, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	defer reloaded.shutdown()
	if n := reloaded.Library().ReplanningLimit; n == nil || *n != 51 {
		t.Fatal("lost workspace limit after restart")
	}
	in.Trial.ReplanningLimit = new(int64)
	preview(in, "unlimited")
	in.Trial.ReplanningLimit = new(int64(59))
	preview(in, "59")
	if n := (launchOptions{Source: "e2e", CLIEnv: cliEnvironment{planningKey: "3"}}).replanningLimit(w.Library()); n != nil {
		t.Fatal("ignored explicit CLI override")
	}
	if n := (launchOptions{Source: "mcp"}).replanningLimit(w.Library()); n == nil || *n != 51 {
		t.Fatal("agent missed workspace setting")
	}
	script, err := d.SaveCase(TestCase{Mode: "script", URL: "https://example.invalid", Name: "免模型", Script: "await page.title()"})
	if err != nil {
		t.Fatal(err)
	}
	preview(LaunchRequest{Workers: 1, Browser: "headless", CaseIDs: []string{script.ID}}, "auto")
	backup, _ := json.Marshal(w.Library().assetBackup())
	save(new(int64))
	preview(q, "unlimited")
	for _, replace := range []bool{false, true} {
		p, err := d.PreviewBackup(string(backup))
		if err != nil || p.Settings.ReplanningLimit == nil || *p.Settings.ReplanningLimit != 51 {
			t.Fatal("backup lost limit", err)
		}
		if _, err := d.RestoreAssets(string(backup), p.PreviewKey, replace); err != nil {
			t.Fatal(err)
		}
		if replace {
			preview(q, "51")
		} else {
			preview(q, "unlimited")
		}
	}
	save(nil)
	preview(q, "auto")
}

// Match the v9 wire contract without requiring a packaged macOS release.
// The stub deliberately returns an error on the first submission.
type legacyTrialService struct {
	workspaceService
	starts chan launchOptions
}

func (s *legacyTrialService) Call(req LocalRequest, res *LocalReply) error {
	if req.Operation == "library" {
		return s.workspaceService.Call(req, res)
	}
	if req.Operation != "start" {
		return errors.New("unexpected request: " + req.Operation)
	}
	var a desktopArgs
	if err := json.Unmarshal(req.Params, &a); err != nil {
		return err
	}
	s.starts <- a.Options
	if len(s.starts) == 1 {
		res.Message = errServiceUpgrade.Error()
		return nil
	}
	c := a.Options.Files[0]
	r := Run{ID: "legacy", Source: a.Options.Source, InputHash: a.Options.InputHash, Status: "failed", Cases: []CaseResult{{ID: c.ID, Mode: c.Mode, Generated: true, Steps: []Step{{Text: "AI 重新规划 · 25/" + a.Options.CLIEnv[planningKey] + " 轮"}}}}}
	res.Data, _ = json.Marshal(r)
	return nil
}
func TestTrialLegacyConfirmation(t *testing.T) {
	w := newTestApp(t)
	p, err := w.SaveProvider(mockProvider("http://127.0.0.1:1/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.SelectModel(p.ID + ":deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	service := &legacyTrialService{workspaceService{w}, make(chan launchOptions, 8)}
	server := rpc.NewServer()
	if err = server.RegisterName("Local", service); err != nil {
		t.Fatal(err)
	}
	left, right := net.Pipe()
	go server.ServeConn(left)
	c := &localClient{client: rpc.NewClient(right)}
	defer c.close()
	d := Desktop{client: c, media: w}
	c.prePlanning.Store(true)
	c.preMatrix.Store(true)
	q := LaunchRequest{Workers: 1, Browser: "headless", Trial: &PromptTrial{URL: "https://example.invalid", Steps: "点击按钮", Expected: "订单"}}
	if _, err = d.PreviewRun(q); !errors.Is(err, errServiceUpgrade) {
		t.Fatal("v8 was accepted", err)
	}
	c.preMatrix.Store(false)
	if err = d.SaveRunSettings(RunSettings{Workers: 1, Video: "off", ReplanningLimit: new(int64(3))}); !errors.Is(err, errServiceUpgrade) {
		t.Fatal("legacy settings must not silently drop the limit", err)
	}
	plan, err := d.PreviewRun(q)
	if err != nil || plan.ReplanningLimit == nil || *plan.ReplanningLimit != 0 {
		t.Fatal(plan, err)
	}
	if _, err = d.StartRun(q); err == nil {
		t.Fatal("missing confirmation")
	}
	q.PreviewKey = plan.PreviewKey
	q.Trial.ReplanningLimit = new(int64(9))
	if _, err = d.StartRun(q); err == nil || len(service.starts) > 0 {
		t.Fatal("changed limit accepted")
	}
	q.Trial.ReplanningLimit = nil
	if _, err = d.StartRun(q); err == nil || len(service.starts) != 1 {
		t.Fatal("server error was retried", err)
	}
	r, err := d.StartRun(q)
	if err != nil || r.Source != "trial" || r.Cases[0].Generated || r.Cases[0].Steps[0].Text != "AI 重新规划 · 第 25 轮" {
		t.Fatal(r, err)
	}
	for range 2 {
		opts := <-service.starts
		if opts.Source != "desktop" || len(opts.Files) != 1 || len(opts.CLIEnv) != 1 || opts.CLIEnv[planningKey] != trialV9PlanningLimit || opts.PreviewKey == "" || !strings.HasPrefix(plan.PreviewKey, opts.PreviewKey+".") {
			t.Fatal("unexpected legacy conversion")
		}
	}
	old := r.snapshot()
	old.Source = "desktop"
	old.ReplanningLimit = nil
	saveTestRun(t, w, old)
	ordinary := old.snapshot()
	ordinary.InputHash = ""
	ordinary.ID = "saved"
	ordinary.Cases[0].ID = "trial-not-temporary"
	saveTestRun(t, w, ordinary)
	recent, err := w.recentResults()
	if err != nil || recent.LatestWebID != "saved" || len(recent.Cases) != 1 {
		t.Fatal("trial confused with normal case", recent, err)
	}
	if got, err := w.findRun("legacy"); err != nil || got.Source != "trial" || got.ReplanningLimit == nil || *got.ReplanningLimit != 0 {
		t.Fatal("lost legacy details", got, err)
	}
}

func TestReplanningSettingsIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("requires local Chromium")
	}
	// An active batch keeps the confirmed limit when the global setting changes.
	w := newTestApp(t)
	t.Setenv(planningKey, "1")
	server, clicks, plans := planningModelFixture(t, 4)
	defer server.Close()
	p, err := w.SaveProvider(mockProvider(server.URL+"/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.SelectModel(p.ID + ":deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	d := Desktop{client: &localClient{direct: w}, media: w}
	settings := RunSettings{Workers: 1, Video: "off", ReplanningLimit: new(int64)}
	if err = d.SaveRunSettings(settings); err != nil {
		t.Fatal(err)
	}
	saved, err := d.SaveCase(TestCase{Mode: "yaml", Name: "规划上限", URL: server.URL + "/test", YAML: "tasks:\n  - name: 规划\n    flow:\n      - aiAct: 点击按钮\n      - aiAssert: 出现 Done\n"})
	if err != nil {
		t.Fatal(err)
	}
	q := LaunchRequest{Workers: 1, Browser: "headless", CaseIDs: []string{saved.ID}}
	start := func() Run {
		t.Helper()
		p, err := d.PreviewRun(q)
		if err != nil {
			t.Fatal(err)
		}
		q.PreviewKey = p.PreviewKey
		r, err := d.StartRun(q)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	run := start()
	settings.ReplanningLimit = new(int64(2))
	if err = d.SaveRunSettings(settings); err != nil {
		t.Fatal(err)
	}
	run = waitForTrial(t, &d, run)
	if run.Status != "passed" || run.ReplanningLimit == nil || *run.ReplanningLimit != 0 || clicks.Load() != 4 || plans.Load() != 5 {
		t.Fatalf("unlimited YAML: clicks=%d plans=%d run=%+v", clicks.Load(), plans.Load(), run)
	}
	plans.Store(0)
	run = waitForTrial(t, &d, start())
	if run.Status != "failed" || run.ReplanningLimit == nil || *run.ReplanningLimit != 2 || plans.Load() != 3 || !strings.Contains(run.Cases[0].Error, "2 轮重新规划上限") {
		t.Fatalf("custom YAML: plans=%d run=%+v", plans.Load(), run)
	}
	t.Log("saved YAML passed with 4 re-plans and stopped at 2 after the settings change")
}
