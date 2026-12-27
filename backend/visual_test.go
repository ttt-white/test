package main

import (
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestVisualApprovalAndTolerance(t *testing.T) {
	w := newTestApp(t)
	result := CaseResult{ID: "web", Origin: "https://example.com", Mode: "script", Snapshot: &BrowserSnapshot{RunProfile: RunProfile{"chromium", 320, 640, "light"}, Platform: "darwin-arm64", Version: "1", Scale: 1}}
	dir := t.TempDir()
	path := filepath.Join(dir, shotName(0))
	img := image.NewNRGBA(image.Rect(0, 0, 10, 10))
	render := func() {
		f, e := os.Create(path)
		if e != nil {
			t.Fatal(e)
		}
		if e = png.Encode(f, img); e != nil {
			t.Fatal(e)
		}
		f.Close()
	}
	render()
	policy := VisualPolicy{Tolerance: 5}
	v := w.compareVisual(dir, 0, result, policy)
	if v.State != "pending" {
		t.Fatal(v)
	}
	if err := os.MkdirAll(filepath.Dir(w.baseline(result)), 0700); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(path)
	if err := writeAtomic(w.baseline(result), b); err != nil {
		t.Fatal(err)
	}
	img.SetNRGBA(1, 1, color.NRGBA{R: 255, A: 255})
	render()
	v = w.compareVisual(dir, 0, result, policy)
	if v.Pixels != 1 || v.State != "changed" || !fileExists(filepath.Join(dir, visualFile(0, "diff"))) {
		t.Fatal(v)
	}
	policy.Percent = 1
	if v = w.compareVisual(dir, 0, result, policy); v.State != "passed" {
		t.Fatal(v)
	}
	img = image.NewNRGBA(image.Rect(0, 0, 11, 10))
	render()
	if v = w.compareVisual(dir, 0, result, policy); v.State != "size" {
		t.Fatal(v)
	}
	result.Snapshot.Color = "dark"
	if v = w.compareVisual(dir, 0, result, policy); v.State != "pending" {
		t.Fatal(v)
	}
}
func TestPageChecksLocal(t *testing.T) {
	if os.Getenv("WORKBENCH_MATRIX") != "1" {
		t.Skip("set WORKBENCH_MATRIX=1")
	}
	w := newTestApp(t)
	w.state.Video = "off"
	var hits, round atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/items" {
			hits.Add(1)
			rw.WriteHeader(404)
			return
		}
		bg := "white"
		if round.Load() > 1 {
			bg = "yellow"
		}
		rw.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(rw, `<body style="background:%s;color:black"><span id="clock">%d</span><label>筛选<input></label><div id="result"></div><script>console.error('PRIVATE-LOG');fetch('/items?secret=PRIVATE-QUERY').then(r=>r.json()).then(x=>document.querySelector('#result').textContent=x.length)</script></body>`, bg, round.Load())
	}))
	defer server.Close()
	c, err := w.SaveCase(TestCase{Name: "视觉检查", Mode: "script", URL: server.URL, Script: `await expect(page.locator('#result')).toHaveText('0')`})
	if err != nil {
		t.Fatal(err)
	}
	s := Suite{Name: "检查", Workers: 1, Browser: "headless", Profiles: []RunProfile{{"chromium", 390, 844, "light"}}, CaseIDs: []string{c.ID}, Checks: &PageChecks{Accessibility: true, Evidence: true, Mocks: []NetworkMock{{Method: "GET", Path: "/items", Body: "[]", Status: 500}}, Visual: &VisualPolicy{Masks: []string{"#clock"}}}}
	s, err = w.saveSuite(s)
	if err != nil {
		t.Fatal(err)
	}
	run := func() Run {
		t.Helper()
		task, err := w.launchWith(launchOptions{Source: "desktop", SuiteID: s.ID}, nil)
		if err != nil {
			t.Fatal(err)
		}
		<-task.done
		r := task.run
		result := r.Cases[0]
		data, _ := json.Marshal(r)
		if hits.Load() != 0 || result.Capture != nil || result.Evidence == nil || result.Evidence.MockHits != 1 || result.Evidence.Console < 1 || strings.Contains(string(data), "PRIVATE") || fileExists(filepath.Join(task.dir, "checks.json")) || result.Visual == nil {
			t.Fatal(string(data))
		}
		return r
	}
	first := run()
	v := first.Cases[0].Visual
	if first.Status != "failed" || v.State != "pending" {
		t.Fatal(first)
	}
	if w.approveVisual(first.ID, 0, "invalid") == nil {
		t.Fatal("accepted stale review")
	}
	if err := w.approveVisual(first.ID, 0, v.CurrentHash); err != nil {
		t.Fatal(err)
	}
	round.Add(1)
	second := run()
	if second.Status != "passed" || second.Cases[0].Visual.Pixels != 0 {
		t.Fatal(second)
	}
	round.Add(1)
	third := run()
	v3 := third.Cases[0].Visual
	if third.Status != "failed" || v3.State != "changed" || v3.BaseHash != v.CurrentHash {
		t.Fatal(third)
	}
	for _, kind := range []string{"base", "diff"} {
		if _, e := w.visualImage(third.ID, 0, kind); e != nil {
			t.Fatal(e)
		}
	}
	if err := w.approveVisual(third.ID, 0, v3.CurrentHash); err != nil {
		t.Fatal(err)
	}
	if w.approveVisual(first.ID, 0, v.CurrentHash) == nil {
		t.Fatal("old report replaced newer baseline")
	}
}
func TestPageRulesValidation(t *testing.T) {
	for _, path := range []string{"https://example.com", "/login", "/users?param=a", "/a/../b", "/a/./b", "/api%2Fuser", "//origin", "/token"} {
		if (&PageChecks{Mocks: []NetworkMock{{Path: path, Method: "GET", Status: 200}}}).validate("headless") == nil {
			t.Fatal(path)
		}
	}
	if (&PageChecks{Visual: &VisualPolicy{Percent: 99, Pixels: 23}}).validate("headless") == nil {
		t.Fatal("ambiguous limit")
	}
}

func TestVisualScope(t *testing.T) {
	v := PageChecks{Visual: &VisualPolicy{Masks: []string{".date"}}}
	original := v.visualScope("headed", "qa")
	v.Visual.Tolerance = 5
	v.Visual.Percent = 0.1
	if v.visualScope("headed", "qa") != original || v.visualScope("headed", "stage") == original || v.visualScope("headless", "qa") == original {
		t.Fatal("environment, browser mode or threshold scope is incorrect")
	}
	v.Mocks = []NetworkMock{{Method: "GET", Path: "/orders", Body: "[]", Status: 200}}
	if v.visualScope("headed", "qa") == original {
		t.Fatal("mock affected an existing reference")
	}
	v.Mocks = nil
	v.Visual.Masks = nil
	if v.visualScope("headed", "qa") == original {
		t.Fatal("mask affected an existing reference")
	}
}
