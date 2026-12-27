package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestTimedSlotsAndConditions(t *testing.T) {
	monday := time.Date(2026, time.December, 28, 9, 5, 25, 0, time.UTC)
	cfg := TimedSuite{SuiteID: "suite", Frequency: "weekdays", At: "09:05", PreviewKey: "test"}
	if !cfg.due(monday) || cfg.due(monday.Add(-24*time.Hour)) || cfg.due(monday.Add(90*time.Second)) {
		t.Fatal("weekday or missed minute handling")
	}
	cfg.Frequency = "daily"
	if !cfg.due(monday.Add(-24*time.Hour)) || cfg.due(monday.Add(time.Hour)) {
		t.Fatal("daily handling")
	}
	cfg.Frequency = "hourly"
	cfg.LastSlot = monday.Format("200601021504")
	if cfg.due(monday) || cfg.due(monday.Add(-time.Hour)) || !cfg.due(monday.Add(time.Hour)) {
		t.Fatal("duplicate hour")
	}
	cfg.Paused = "invalid"
	if cfg.due(monday.Add(time.Hour)) {
		t.Fatal("paused")
	}
	for _, at := range []string{"24:00", "9:00", "02:61", "", "09:05:00"} {
		cfg.At = at
		if cfg.valid() {
			t.Fatal(at)
		}
	}
	for _, p := range []RunPreview{{}, {Browser: "api", Cases: []PreviewCase{{}}}, {ModelIssue: "missing", Cases: []PreviewCase{{}}}, {Unmapped: []string{"a"}, Cases: []PreviewCase{{}}}, {Cases: []PreviewCase{{Issue: "invalid"}}}, {Cases: []PreviewCase{{Write: true}}}} {
		if p.allowTimed() == nil {
			t.Fatal(p)
		}
	}
}
func TestTimedDuplicateWindowsAndStalePreview(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	c, err := d.SaveCase(TestCase{Name: "one", URL: "https://test.invalid/", Mode: "script", Script: "return"})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "sample", CaseIDs: []string{c.ID}, Browser: "headless", Workers: 1})
	if err != nil {
		t.Fatal(err)
	}
	p, err := d.PreviewRun(LaunchRequest{SuiteID: suite.ID})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, time.December, 28, 9, 5, 25, 0, time.UTC)
	cfg := TimedSuite{SuiteID: suite.ID, Frequency: "daily", At: "09:05", PreviewKey: p.PreviewKey}
	w.mu.Lock()
	w.state.Timed = []TimedSuite{cfg}
	w.mu.Unlock()
	var claimed atomic.Int32
	var workers sync.WaitGroup
	for range 4 {
		workers.Go(func() {
			_, ok, err := w.claimTimed(cfg, now)
			if err != nil {
				t.Error(err)
			}
			if ok {
				claimed.Add(1)
			}
		})
	}
	workers.Wait()
	if claimed.Load() != 1 || len(w.board().Active) > 0 {
		t.Fatal("duplicate claim")
	}
	c.Name = "new version"
	if _, err = d.SaveCase(c); err != nil {
		t.Fatal(err)
	}
	if err = d.SetTimedSuite(cfg, true); err == nil {
		t.Fatal("stale preview")
	}
	if err = w.checkTimedSuites(now.Add(24 * time.Hour)); err != nil {
		t.Fatal(err)
	}
	if w.board().HasTimed || len(w.board().Active) > 0 || len(w.board().Notices) != 1 || w.Library().Timed[0].Paused == "" {
		t.Fatal("changes must pause before dispatch")
	}
	if err = d.DeleteSuite(suite.ID); err != nil || len(w.Library().Timed) != 0 {
		t.Fatal(err)
	}
}

// Drive a single due minute in a temporary workbench. No timers or external
// registrations are used, and the only site is an ephemeral loopback fixture.
func TestTimedLocalDispatch(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("enable browser integration")
	}
	var visits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/test" {
			rw.WriteHeader(http.StatusNoContent)
			return
		}
		visits.Add(1)
		fmt.Fprint(rw, "<title>local</title>")
	}))
	defer server.Close()
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	c, err := d.SaveCase(TestCase{Mode: "script", Name: "本机网页", Script: `await expect(page).toHaveTitle('local')`, URL: server.URL + "/test"})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "仅测试", Browser: "headless", Workers: 1, CaseIDs: []string{c.ID}})
	if err != nil {
		t.Fatal(err)
	}
	p, err := d.PreviewRun(LaunchRequest{SuiteID: suite.ID})
	if err != nil {
		t.Fatal(err)
	}
	simulated := time.Now().AddDate(0, 0, 1)
	cfg := TimedSuite{SuiteID: suite.ID, At: simulated.Format("15:04"), Frequency: "daily", PreviewKey: p.PreviewKey}
	if err = d.SetTimedSuite(cfg, true); err != nil {
		t.Fatal(err)
	}
	if err = w.checkTimedSuites(simulated); err != nil {
		t.Fatal(err)
	}
	if err = w.checkTimedSuites(simulated); err != nil {
		t.Fatal(err)
	}
	w.runMu.Lock()
	var done chan struct{}
	if len(w.tasks) > 0 {
		done = w.tasks[0].done
	}
	w.runMu.Unlock()
	if done != nil {
		waitTask(t, done)
	}
	board := w.board()
	rows, err := w.History()
	if err != nil || len(rows) != 1 || rows[0].Status != "passed" || rows[0].Source != "timed" || rows[0].SuiteID != suite.ID || len(board.Notices) != 1 || board.Notices[0].RunID != rows[0].ID || visits.Load() != 1 {
		t.Fatal("expected one successful run and one notification", board, rows, err)
	}
	if err = d.SetTimedSuite(cfg, false); err != nil || w.board().HasTimed {
		t.Fatal("disable", err)
	}
}
