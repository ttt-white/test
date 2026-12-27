package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestBatchValidation(t *testing.T) {
	w := newTestApp(t)
	cases := w.Library().Cases
	group, err := pickCases(cases, []string{cases[2].ID, cases[0].ID, cases[2].ID}, false)
	if err != nil || len(group) != 2 || group[0].ID != cases[2].ID || group[1].ID != cases[0].ID {
		t.Fatal("deduplication or order failed", err)
	}
	for _, count := range []int{-1, 0} {
		if _, err := w.Start(nil, "headless", true, count); err == nil {
			t.Fatal("accepted invalid worker count", count)
		}
	}
	if _, err := w.Start(nil, "other", true, 1); err == nil {
		t.Error("unknown browser accepted")
	}
	if err := w.cli([]string{"--workers", "16", "--list"}); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"0", "-1", "", "1.5"} {
		if err := w.cli([]string{"--workers", value, "--list"}); err == nil {
			t.Error("accepted invalid CLI worker count", value)
		}
	}
	if err := w.cli([]string{"--browser", "ego", "--headless"}); err == nil {
		t.Error("ego headless accepted")
	}
	if err := w.cli([]string{"--yaml", "x.yaml", "--case", "todo-add"}); err == nil {
		t.Error("mixed CLI arguments accepted")
	}
}

func TestYAMLValidation(t *testing.T) {
	w := newTestApp(t)
	targets := []TestCase{
		{Mode: "yaml", Name: "本地", URL: "http://localhost:8080", YAML: "tasks: [{flow: [{sleep: 35}]}]"},
		{Mode: "yaml", Name: "AI", URL: "http://localhost:8080", Steps: "填写姓名\n\n点击提交", Expected: "出现提交成功"},
	}
	if model, err := w.prepareYAML(targets[:1]); err != nil || model {
		t.Fatal("local YAML should not request a model", err)
	}
	if model, err := w.prepareYAML(targets); err != nil || !model || strings.Count(targets[1].YAML, "aiAct:") != 2 || !strings.Contains(targets[1].YAML, "aiAssert:") {
		t.Error("AI YAML generation failed", err)
	}
	for _, src := range []string{"tasks: [", "tasks: []", "tasks: [{flow: [{sleep: -1}]}]", "tasks: [{flow: [{aiAssert: '$" + "{MIDSCENE_MODEL_API_KEY}'}]}]", "tasks: [{flow: [{other: true}]}]", "web: {url: 'file:///tmp'}\ntasks: [{flow: [{sleep: 5}]}]"} {
		if _, err := w.SaveCase(TestCase{Name: "invalid", Mode: "yaml", URL: "https://example.com", YAML: src}); err == nil {
			t.Error("accepted invalid YAML", src)
		}
	}
}

func TestParallelIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_INTEGRATION=1 to run Chromium")
	}
	w := newTestApp(t)
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	var active, peak, total atomic.Int32
	gate := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/favicon.ico" {
			return
		}
		current := active.Add(1)
		defer active.Add(-1)
		total.Add(1)
		for prev := peak.Load(); current > prev && !peak.CompareAndSwap(prev, current); prev = peak.Load() {
		}
		select {
		case <-gate:
		case <-r.Context().Done():
			return
		case <-time.After(25 * time.Second):
			return
		}
		if r.URL.Path == "/2" {
			out.WriteHeader(404)
			return
		}
		out.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(out, "<title>%s</title><h1>已加载</h1>", r.URL.Path)
	}))
	defer srv.Close()
	defer w.shutdown()
	var ids []string
	for i := 0; i < 5; i++ {
		c := TestCase{Mode: "script", URL: fmt.Sprintf("%s/%d", srv.URL, i), Name: fmt.Sprintf("测试 %d", i), Script: fmt.Sprintf("await expect(page).toHaveTitle('/%d')", i)}
		if i == 1 {
			c.Mode = "yaml"
			c.YAML = "tasks:\n  - name: 验证\n    flow:\n      - javascript: |\n          if (document.title !== '/1') throw Error('页面不匹配')\n      - recordToReport: 已完成"
		}
		saved, err := w.SaveCase(c)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, saved.ID)
	}
	for _, stop := range []bool{true, false} {
		total.Store(0)
		peak.Store(0)
		task, err := w.launch(ids, "headless", false, 3, "unused", func(msg string) { t.Log(msg) })
		if err != nil {
			t.Fatal(err)
		}
		waitFor(t, func() bool { return active.Load() == 3 })
		snapshot := w.Current()
		if snapshot.Workers != 3 || snapshot.Model != "" || snapshot.Cases[3].Status != "pending" || snapshot.Cases[4].Status != "pending" {
			t.Fatal("incorrect running state", snapshot)
		}
		if stop {
			w.Stop()
		} else {
			close(gate)
		}
		waitTask(t, task.done)
		waitFor(t, func() bool { return active.Load() == 0 })
		r := w.Current()
		if peak.Load() != 3 || !r.Report {
			t.Fatalf("peak %d, report %t", peak.Load(), r.Report)
		}
		if stop {
			if r.Status != "canceled" || total.Load() != 3 {
				t.Fatal("queued work started after stop", r)
			}
			for _, c := range r.Cases {
				if c.Status != "canceled" {
					t.Fatal("cancellation failed", c)
				}
			}
		} else {
			if total.Load() != 5 || r.Status != "failed" || !r.Replay {
				t.Fatal("mixed batch did not finish", r)
			}
			for i, c := range r.Cases {
				expected := "passed"
				if i == 2 {
					expected = "failed"
				}
				if c.Status != expected || !c.Screenshot || c.Video == "" || !fileExists(filepath.Join(task.dir, videoName(i, c.Video))) {
					t.Errorf("bad result for case %d %+v", i, c)
				}
			}
		}
	}
	if runs, err := w.History(); err != nil || len(runs) != 2 || runs[0].Workers != 3 {
		t.Error("history lost parallel configuration", err)
	}
}
func waitFor(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatal("condition timed out")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
