package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDraftWithoutReport(t *testing.T) {
	w := newTestApp(t)
	run := Run{ID: "draft-only", Status: "passed", Browser: "headless", VideoPolicy: "off", Cases: []CaseResult{{ID: "check", Mode: "ai", Status: "passed"}, {ID: "script", Mode: "script", Status: "passed"}}}
	dir := saveTestRun(t, w, run)
	const source = "await expect(page.getByText('Done')).toBeVisible()"
	for _, name := range []string{"playwright-0.json", "playwright-1.json"} {
		if err := writeJSON(filepath.Join(dir, name), map[string]string{"script": source}); err != nil {
			t.Fatal(err)
		}
	}
	batch := &task{run: run, dir: dir}
	w.collectBrowserResults(t.Context(), batch, Workspace{}, nil)
	if batch.run.Replay || !batch.run.Cases[0].Generated || batch.run.Cases[1].Generated {
		t.Fatal("incorrect independent script flags", batch.run)
	}
	saveTestRun(t, w, batch.run)
	got, err := w.GeneratedScript(t.Context(), run.ID, 0)
	if err != nil || got != source {
		t.Fatalf("script = %q / %v", got, err)
	}
	for _, i := range []int{-1, 1, 2} {
		if _, err = w.GeneratedScript(t.Context(), run.ID, i); err == nil {
			t.Fatal("invalid case or script run", i)
		}
	}
	if recent, err := w.recentResults(); err != nil || len(recent.Cases) != 2 || recent.Cases[0].ScriptRun != run.ID {
		t.Fatal("missing editor shortcut", recent, err)
	}
	batch.run.Source = "trial"
	batch.run.Status = "failed"
	batch.run.Cases = batch.run.Cases[:1]
	saveTestRun(t, w, batch.run)
	if _, err := w.GeneratedScript(t.Context(), run.ID, 0); err == nil {
		t.Fatal("failed trial exposed a replayable script")
	}
}

func TestScrolledTrialDraft(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("requires local Chromium")
	}
	w := newTestApp(t)
	server, clicks, plans := localModelFixture(t)
	defer server.Close()
	d := &Desktop{client: trialClient(t, w, server.URL), media: w}
	trial := &PromptTrial{URL: server.URL + "/below-fold", Steps: "点击「Submit」按钮", Expected: "页面显示「Done」"}
	in := LaunchRequest{Trial: trial, Workers: 1, Browser: "headless"}
	run := func() Run {
		p, err := d.PreviewRun(in)
		if err != nil {
			t.Fatal(err)
		}
		in.PreviewKey = p.PreviewKey
		r, err := d.StartRun(in)
		if err != nil {
			t.Fatal(err)
		}
		return waitForTrial(t, d, r)
	}
	r := run()
	if r.Status != "passed" || !r.Cases[0].Generated || clicks.Load() != 1 || plans.Load() != 2 {
		t.Fatalf("scroll trial: %+v clicks=%d plans=%d", r, clicks.Load(), plans.Load())
	}
	var logged bool
	for _, s := range r.Cases[0].Steps {
		if strings.HasPrefix(s.Text, "滚动 · 页面") {
			logged = true
		}
	}
	if !logged {
		t.Fatal("missing browser scroll in timeline", r.Cases[0].Steps)
	}
	dir := filepath.Join(w.home, "runs", r.ID)
	if err := os.Remove(filepath.Join(dir, "midscene.html")); err != nil {
		t.Fatal(err)
	}
	body, err := d.GeneratedScript(t.Context(), r.ID, 0)
	if err != nil || !strings.Contains(body, "window.scrollTo") || !strings.Contains(body, "#submit") || strings.Count(body, ".click(") != 1 || strings.Index(body, "scrollTo") > strings.Index(body, ".click(") || strings.Contains(body, "throw new Error") {
		t.Fatalf("generated %s: %v", body, err)
	}
	trial.Script, trial.TrialRunID = body, r.ID
	verified := run()
	if verified.Status != "passed" || clicks.Load() != 2 || plans.Load() != 2 {
		t.Fatalf("replay: %+v clicks=%d plans=%d", verified, clicks.Load(), plans.Load())
	}
}

func TestDraftFromLegacyIndex(t *testing.T) {
	w := newTestApp(t)
	r := Run{ID: "legacy-index", Browser: "headless", Status: "passed", Cases: []CaseResult{{Mode: "ai", Status: "passed"}}}
	dir := saveTestRun(t, w, r)
	const script = "await expect(page.getByText('Verified')).toBeVisible()"
	if err := writeJSON(filepath.Join(dir, "timeline.json"), replayData{Scripts: map[int]string{0: script}}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "playwright-0.json"), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := w.GeneratedScript(t.Context(), r.ID, 0); err != nil || got != script {
		t.Fatal(got, err)
	}
	if _, err := w.MediaURL(r.ID, "draft", 0); err == nil {
		t.Fatal("draft should not be served as playback media")
	}
	if _, err := w.readReplay(t.Context(), "../other"); err == nil {
		t.Fatal("invalid history path")
	}
}

func TestScrollTriggeredFlow(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("requires local Chromium")
	}
	w := newTestApp(t)
	w.state.Video = "off"
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/feed" {
			out.Header().Set("Content-Type", "application/json")
			fmt.Fprint(out, "{}")
			return
		}
		out.Header().Set("Content-Type", "text/html")
		fmt.Fprint(out, `<!doctype html><section style="height:300px;overflow:auto" id="feed"><div style="height:8000px"></div></section><script>document.querySelector('section').onscroll=()=>fetch('/api/feed?cursor=private-value')</script>`)
	}))
	defer srv.Close()
	row, err := w.SaveCase(TestCase{Name: "列表末步滚动", Mode: "script", URL: srv.URL, Script: `await page.locator('#feed').evaluate(el=>el.scrollTo(0,1500))`})
	if err != nil {
		t.Fatal(err)
	}
	job, err := w.launch([]string{row.ID}, "headless", false, 1, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, job.done)
	item := job.run.Cases[0]
	if job.run.Status != "passed" || item.Capture == nil || len(item.Capture.Calls) != 1 {
		t.Fatalf("missing scroll traffic: %+v %+v", item, item.Capture)
	}
	call := item.Capture.Calls[0]
	if call.Path != "/api/feed" || call.Step < 1 || call.Step > len(item.Steps) || !strings.HasPrefix(item.Steps[call.Step-1].Text, "滚动 · 区域 · 向下") {
		t.Fatalf("request missing its scroll step: %+v %+v", call, item.Steps)
	}
	for _, step := range item.Steps {
		if strings.Contains(step.Text, "workbench:flush-scroll") || strings.Contains(step.Text, "private-value") {
			t.Fatal(step)
		}
	}
}
