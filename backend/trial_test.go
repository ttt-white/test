package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type trialDesktop struct {
	*Desktop
	dir string
}

func (d trialDesktop) ExportPlaywright(_, source string) (bool, error) {
	return true, os.WriteFile(filepath.Join(d.dir, "trial.spec.ts"), []byte(source), 0600)
}
func (d trialDesktop) ExportYAML(_, source string) (bool, error) {
	return true, os.WriteFile(filepath.Join(d.dir, "trial.yaml"), []byte(source), 0600)
}

func (d trialDesktop) GeneratedScript(id string, i int) (string, error) {
	return d.Desktop.GeneratedScript(context.Background(), id, i)
}
func (d trialDesktop) Environment() (EnvInfo, error) { return EnvInfo{}, nil }

func TestPromptTrialUI(t *testing.T) {
	if os.Getenv("WORKBENCH_TRIAL_UI") != "1" {
		t.Skip("requires local Chromium")
	}
	for _, mode := range []string{"trial", "trial-goal"} {
		t.Run(mode, func(t *testing.T) { checkTrialUI(t, mode) })
	}
}

func checkTrialUI(t *testing.T, mode string) {
	w := newTestApp(t)
	server, clicks, plans := localModelFixture(t)
	defer server.Close()
	client := trialClient(t, w, server.URL)
	before := len(w.Library().Cases)
	dir, err := os.MkdirTemp(w.root, ".trial-ui-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	d := trialDesktop{&Desktop{client: client, media: w}, dir}
	preview, err := d.PreviewRun(LaunchRequest{Trial: &PromptTrial{URL: server.URL + "/test", Steps: "点击按钮", Expected: "页面显示「Done」"}, Workers: 1, Browser: "headless"})
	if err != nil || preview.Model != "deepseek-flash" || preview.PreviewKey == "" || preview.ModelIssue != "" {
		t.Fatal("trial preview", preview, err)
	}
	runAPIUI(t, d, server.URL, mode)
	lib, err := d.Library()
	if err != nil {
		t.Fatal(err)
	}
	rows := lib.Cases
	wantStep := "点击按钮"
	if mode == "trial-goal" {
		wantStep = "点击「Click me」按钮"
	}
	if len(rows) != before+1 || rows[0].Mode != "script" || rows[0].Steps != wantStep || (mode == "trial" && rows[0].Expected != "页面显示「Done」") || clicks.Load() != 2 || plans.Load() != 2 {
		t.Fatalf("saved %d clicks %d plans %d", len(rows)-before, clicks.Load(), plans.Load())
	}
	page, err := d.HistoryPage(HistoryQuery{})
	if err != nil || page.Total != 3 {
		t.Fatal("unexpected history", page.Total, err)
	}
	for _, row := range page.Rows {
		if row.Source != "trial" || len(row.Cases) != 1 || row.Status != "passed" && row.Cases[0].Generated {
			t.Fatalf("unexpected trial history: %+v", row)
		}
	}
	if recent, err := d.RecentResults(); err != nil || recent.LatestWebID != "" || len(recent.Cases) != 0 {
		t.Fatal("trial leaked into editor", recent, err)
	}

	yaml, err := os.ReadFile(filepath.Join(dir, "trial.yaml"))
	test := []TestCase{{Mode: "yaml", YAML: string(yaml)}}
	if err != nil {
		t.Fatal(err)
	}
	if ai, err := w.prepareYAML(test); err != nil || !ai || test[0].URL != server.URL+"/test" || !strings.Contains(test[0].YAML, "aiAssert") {
		t.Fatal("invalid YAML export", err)
	}
	cmd := exec.CommandContext(t.Context(), nodeBinary(), filepath.Join(w.root, "node_modules/playwright/cli.js"), "test", "trial.spec.ts", "--reporter=line")
	cmd.Dir = dir
	cmd.Env = connection{}.env()
	if output, err := cmd.CombinedOutput(); err != nil || clicks.Load() != 3 || plans.Load() != 2 {
		t.Fatalf("exported spec: %v %s", err, output)
	}
}

func TestTrialUsesOnlyConfirmedInput(t *testing.T) {
	w := newTestApp(t)
	p, err := w.SaveProvider(mockProvider("http://127.0.0.1:1/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.SelectModel(p.ID + ":deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	n := len(w.Library().Cases)
	input := PromptTrial{URL: "https://example.invalid/cart", Steps: "点击提交", Expected: "页面显示成功"}
	req := LaunchRequest{Trial: &input, Workers: 1, Browser: "headless"}
	plan, err := w.preview(req)
	if err != nil || len(plan.Cases) != 1 || !plan.Cases[0].UsesAI || plan.Cases[0].Login || plan.Model == "" {
		t.Fatal(plan, err)
	}
	first := plan.Cases[0]
	for _, bad := range []LaunchRequest{
		{Trial: &input, Browser: "headless", Workers: 1, CaseIDs: []string{w.Library().Cases[0].ID}},
		{Trial: &input, Browser: "headless", Workers: 1, EnvironmentID: "mapped"},
		{Trial: &input, Browser: "ego", Workers: 1},
		{Trial: &input, Browser: "headless", Workers: 1, RetryID: "old"},
		{Trial: &input, Browser: "api", Workers: 1},
	} {
		if _, err = w.preview(bad); err == nil {
			t.Fatalf("unexpected acceptance %+v", bad)
		}
	}
	input.Script = "await expect(page).toHaveTitle('cart')"
	if _, err = w.preview(req); err == nil {
		t.Fatal("script without trial accepted")
	}
	r := Run{ID: "trial-one", Source: "trial", Status: "failed", Browser: "headless", Cases: []CaseResult{{ID: first.ID, Version: first.Version, Mode: "ai", Status: "passed"}}}
	input.TrialRunID = r.ID
	saveTestRun(t, w, r)
	if _, err = w.preview(req); err == nil {
		t.Fatal("script with failed trial accepted")
	}
	r.Status = "passed"
	saveTestRun(t, w, r)
	verified, err := w.preview(req)
	if err != nil || verified.Cases[0].UsesAI || verified.Model != "" || verified.PreviewKey == plan.PreviewKey {
		t.Fatal(verified, err)
	}
	input.Script += "\n// changed"
	again, err := w.preview(req)
	if err != nil || again.PreviewKey == verified.PreviewKey {
		t.Fatal("editing did not invalidate preview")
	}
	input.Expected = "其他条件"
	if _, err = w.preview(req); err == nil {
		t.Fatal("reused a different trial")
	}
	recent, err := w.recentResults()
	if err != nil || len(w.Library().Cases) != n || len(recent.Cases) > 0 || recent.LatestID != "" {
		t.Fatal("trial leaked into editor", err)
	}
}

func trialClient(t *testing.T, w *Workbench, origin string) *localClient {
	t.Helper()
	client := &localClient{direct: w}
	if exe := os.Getenv("WORKBENCH_TRIAL_V9"); exe != "" {
		client = startTrialV9(t, w, exe, origin)
	} else {
		p, err := w.SaveProvider(mockProvider(origin+"/v1"), demoKey)
		if err != nil {
			t.Fatal(err)
		}
		if err = w.SelectModel(p.ID + ":deepseek-flash"); err != nil {
			t.Fatal(err)
		}
	}
	return client
}

// Opt in with the path to an unpacked v0.3.0 or v0.3.1 macOS executable.
// Only this disposable service sees the fixture URL and mock credentials.
func startTrialV9(t *testing.T, w *Workbench, exe, origin string) *localClient {
	t.Helper()
	if !filepath.IsAbs(exe) || packagedRuntime(exe) == "" {
		t.Fatal("expected a packaged Test executable")
	}
	for _, component := range []string{"base", "midscene"} {
		dir := w.runtimeDir(component)
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(w.root, filepath.Join(dir, "install-local")); err != nil {
			t.Fatal(err)
		}
		if err := writeAtomic(filepath.Join(dir, "active"), []byte("install-local")); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(w.home, "lib"), 0700); err != nil {
		t.Fatal(err)
	}
	playwright, err := filepath.EvalSymlinks(filepath.Join(w.root, "node_modules", "playwright"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Dir(playwright), filepath.Join(w.home, "lib", "node_modules")); err != nil {
		t.Fatal(err)
	}
	// v9 resolves any CLIEnv override against its own runner's dotenv files.
	// Stage a disposable copy with a local-only fixture, never touching the
	// installed app or copying model credentials from the desktop process.
	contents := filepath.Join(t.TempDir(), "Test.app", "Contents")
	bin := filepath.Join(contents, "MacOS")
	runner := filepath.Join(contents, "Resources", "runner")
	if err = os.CopyFS(bin, os.DirFS(filepath.Dir(exe))); err != nil {
		t.Fatal(err)
	}
	if err = os.CopyFS(runner, os.DirFS(packagedRuntime(exe))); err != nil {
		t.Fatal(err)
	}
	model := connection{BaseURL: origin + "/v1", Protocol: chat, Name: "deepseek-flash", Family: "deepseek", Key: demoKey}
	var env []string
	for _, pair := range model.env() {
		if strings.HasPrefix(pair, "MIDSCENE_MODEL_") {
			env = append(env, pair)
		}
	}
	if err = writeAtomic(filepath.Join(runner, ".env.local"), []byte(strings.Join(env, "\n"))); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MIDSCENE_MODEL_API_KEY", "desktop-key-must-not-be-used")
	cmd := exec.Command(filepath.Join(bin, filepath.Base(exe)), "workbench-service")
	cmd.Dir = w.home
	cmd.Env = append(connection{}.env(), "MIDSCENE_WORKBENCH_HOME="+w.home, "npm_config_prefix="+w.home)
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	client := &localClient{home: w.home, root: w.root}
	waitFor(t, func() bool {
		var err error
		client.client, err = client.dial()
		return err == nil
	})
	t.Cleanup(client.close)
	if !client.prePlanning.Load() || client.preMatrix.Load() {
		t.Fatal("expected protocol revision 9")
	}
	return client
}

func TestPromptTrialPastTwenty(t *testing.T) {
	if os.Getenv("WORKBENCH_TRIAL_UI") != "1" {
		t.Skip("requires local Chromium")
	}
	const taps = 25
	w := newTestApp(t)
	server, clicks, plans := planningModelFixture(t, taps)
	defer server.Close()
	t.Setenv(planningKey, "20")
	client := trialClient(t, w, server.URL)
	d := &Desktop{client: client, media: w}
	in := LaunchRequest{Trial: &PromptTrial{URL: server.URL + "/test", Steps: "点击按钮 25 次", Expected: "页面显示「Done」"}, Workers: 1, Browser: "headless"}
	preview, err := d.PreviewRun(in)
	if err != nil {
		t.Fatal(err)
	}
	in.PreviewKey = preview.PreviewKey
	r, err := d.StartRun(in)
	if err != nil {
		t.Fatal(err)
	}
	r = waitForTrial(t, d, r)
	if preview.ReplanningLimit == nil || *preview.ReplanningLimit != 0 || r.ReplanningLimit == nil || *r.ReplanningLimit != 0 {
		t.Fatal("unlimited trial was not confirmed and saved")
	}
	if r.Status != "passed" || len(r.Cases) != 1 || clicks.Load() != taps || plans.Load() != taps+1 || r.Cases[0].Replans != taps {
		t.Fatalf("status=%s clicks=%d plans=%d error=%s cases=%+v", r.Status, clicks.Load(), plans.Load(), r.Error, r.Cases)
	}
	progress := false
	for _, s := range r.Cases[0].Steps {
		if strings.Contains(s.Text, "/20 轮") || strings.Contains(s.Text, trialV9PlanningLimit) || strings.Contains(s.Text, "将停止该步骤") {
			t.Fatal(s.Text)
		}
		if s.Text == "AI 重新规划 · 第 25 轮" {
			progress = true
		}
	}
	if !progress {
		t.Fatal("missing progress", r.Cases[0].Steps)
	}
	script, err := d.GeneratedScript(t.Context(), r.ID, 0)
	if err != nil || strings.Count(script, ".click(") != taps || strings.Contains(script, "throw new Error") {
		t.Fatalf("expected exactly %d clicks in draft, got %d: %v", taps, strings.Count(script, ".click("), err)
	}
	in.Trial.Script, in.Trial.TrialRunID = script, r.ID
	preview, err = d.PreviewRun(in)
	if err != nil {
		t.Fatal(err)
	}
	in.PreviewKey = preview.PreviewKey
	verified, err := d.StartRun(in)
	if err != nil {
		t.Fatal(err)
	}
	verified = waitForTrial(t, d, verified)
	if verified.Status != "passed" || clicks.Load() != 2*taps || plans.Load() != taps+1 {
		t.Fatalf("long draft replay failed, clicks %d plans %d: %+v", clicks.Load(), plans.Load(), verified)
	}
	t.Logf("%d actions, %d planning calls, %d re-plans, status=%s", clicks.Load(), plans.Load(), r.Cases[0].Replans, r.Status)
}

func waitForTrial(t *testing.T, d *Desktop, r Run) Run {
	t.Helper()
	var err error
	deadline := time.Now().Add(2 * time.Minute)
	for !complete(r) && time.Now().Before(deadline) {
		time.Sleep(200 * time.Millisecond)
		r, err = d.RunDetail(r.ID)
		if err != nil {
			t.Fatal(err)
		}
	}
	if !complete(r) {
		_ = d.StopRun(r.ID)
		t.Fatal("trial did not finish", r.Status)
	}
	return r
}

func TestPromptTrialCustomAndStop(t *testing.T) {
	if os.Getenv("WORKBENCH_TRIAL_UI") != "1" {
		t.Skip("requires local Chromium")
	}
	w := newTestApp(t)
	server, clicks, plans := planningModelFixture(t, 25)
	defer server.Close()
	t.Setenv(planningKey, "20")
	d := &Desktop{client: trialClient(t, w, server.URL), media: w}
	if !d.client.prePlanning.Load() {
		if err := d.SaveRunSettings(RunSettings{Video: "off", Workers: 1, ReplanningLimit: new(int64(1))}); err != nil {
			t.Fatal(err)
		}
	}
	trial := &PromptTrial{URL: server.URL + "/test", Steps: "点击按钮 25 次", Expected: "页面显示「Done」", ReplanningLimit: new(int64(2))}
	in := LaunchRequest{Trial: trial, Workers: 1, Browser: "headless"}
	p, err := d.PreviewRun(in)
	if err != nil || p.ReplanningLimit == nil || *p.ReplanningLimit != 2 {
		t.Fatal("missing trial override", p, err)
	}
	in.PreviewKey = p.PreviewKey
	trial.ReplanningLimit = new(int64)
	if _, err := d.StartRun(in); err == nil || !strings.Contains(err.Error(), "重新预览") {
		t.Fatal("accepted changed limit", err)
	}
	trial.ReplanningLimit = new(int64(2))
	trial.Steps += "再点一次"
	if _, err := d.StartRun(in); err == nil || !strings.Contains(err.Error(), "重新预览") {
		t.Fatal("accepted changed actions", err)
	}
	trial.Steps = "点击按钮 25 次"
	r, err := d.StartRun(in)
	if err != nil {
		t.Fatal(err)
	}
	r = waitForTrial(t, d, r)
	if r.Status != "failed" || len(r.Cases) != 1 || r.Cases[0].Generated || plans.Load() != 3 || r.Cases[0].Replans != 2 || !strings.Contains(r.Cases[0].Error, "2 轮重新规划上限") || r.ReplanningLimit == nil || *r.ReplanningLimit != 2 {
		t.Fatalf("custom cap: plans=%d run=%+v", plans.Load(), r)
	}
	t.Logf("limit=2: %d planning calls, %d re-plans, status=%s", plans.Load(), r.Cases[0].Replans, r.Status)
	if _, err := d.GeneratedScript(t.Context(), r.ID, 0); err == nil {
		t.Fatal("script for a failed trial")
	}
	trial.ReplanningLimit = new(int64)
	p, err = d.PreviewRun(in)
	if err != nil || p.ReplanningLimit == nil || *p.ReplanningLimit != 0 {
		t.Fatal("unlimited override", p, err)
	}
	in.PreviewKey = p.PreviewKey
	before := clicks.Load()
	r, err = d.StartRun(in)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, func() bool { return clicks.Load() >= before+3 })
	if err := d.StopRun(r.ID); err != nil {
		t.Fatal(err)
	}
	r = waitForTrial(t, d, r)
	if r.Status != "canceled" || r.Source != "trial" || r.Cases[0].Generated || r.ReplanningLimit == nil || *r.ReplanningLimit != 0 {
		t.Fatal("manual stop", r)
	}
	if page, err := d.HistoryPage(HistoryQuery{}); err != nil || page.Total != 2 {
		t.Fatal("unexpected submissions", page.Total, err)
	}
	t.Logf("unlimited override: %d additional clicks, status=%s", clicks.Load()-before, r.Status)
}
