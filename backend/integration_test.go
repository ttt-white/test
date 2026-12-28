package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A local page and model only. Shared with the packaged Windows check.
func localModelFixture(t *testing.T) (*httptest.Server, *atomic.Int32, *atomic.Int32) {
	return planningModelFixture(t, 1)
}

func planningModelFixture(t *testing.T, taps int32) (*httptest.Server, *atomic.Int32, *atomic.Int32) {
	t.Helper()
	clicks, plans := new(atomic.Int32), new(atomic.Int32)
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/broken":
			rw.WriteHeader(404)
			return
		case "/below-fold":
			rw.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(rw, `<!doctype html><style>body{margin:0;height:4000px}button{position:absolute;top:2000px;width:100%;height:140px}</style><button id="submit" onclick="this.innerText='Done';fetch('/clicked')">Submit</button>`)
			return
		case "/test":
			rw.Header().Set("Content-Type", "text/html")
			fmt.Fprint(rw, `<button style="position:absolute;inset:0;width:100%;height:100%" onclick="this.innerText='Done';fetch('/clicked')">Click me</button>`)
			return
		case "/slow":
			select {
			case <-r.Context().Done():
			case <-time.After(10 * time.Second):
			}
			return
		case "/clicked":
			clicks.Add(1)
			return
		case "/v1/responses":
			if r.Header.Get("Authorization") != "Bearer "+demoKey {
				rw.WriteHeader(401)
				return
			}
			content := "CONNECTIVITY_OK"
			b, _ := io.ReadAll(r.Body)
			if strings.Contains(string(b), "main todo input box") {
				content = `{"bbox":[20,50,100,100],"element":{"bbox":[20,50,100,100]}}`
			}
			if strings.Contains(string(b), "main content of this image") {
				content = "form"
			}
			rw.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(rw).Encode(map[string]any{"id": "resp_mock", "object": "response", "model": "gpt-5.5", "status": "completed", "output": []any{map[string]any{"type": "message", "role": "assistant", "content": []any{map[string]string{"type": "output_text", "text": content}}}}})
			return
		case "/v1/chat/completions":
		default:
			rw.WriteHeader(404)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+demoKey {
			rw.WriteHeader(401)
			return
		}
		data, _ := io.ReadAll(r.Body)
		body := string(data)
		var content string
		switch {
		case strings.Contains(body, "CONNECTIVITY_OK"):
			content = "CONNECTIVITY_OK"
		case strings.Contains(body, "main content of this image"):
			content = "form"
		case strings.Contains(body, "GUI click grounding"):
			content = "<|point|>[500,500]<|/point|>"
		case strings.Contains(body, "<action-type>"):
			if plans.Add(1) <= taps {
				content = `<planning>Click</planning><log>Tap</log><action-type>Tap</action-type><action-param-json>{"locate":{"prompt":"Click me","point":[500,500]}}</action-param-json>`
			} else {
				content = `<planning>Done</planning><complete success="true">Done</complete>`
			}
		case strings.Contains(body, "StatementIsTruthy"):
			content = fmt.Sprintf(`<data-json>{"StatementIsTruthy":%t}</data-json>`, clicks.Load() > 0)
		default:
			content = "unexpected"
			t.Log("unrecognized request")
		}
		rw.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(rw).Encode(map[string]any{"id": "mock", "model": "deepseek-flash", "object": "chat.completion", "choices": []any{map[string]any{"index": 0, "finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": content}}}, "usage": map[string]int{"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})
	}))
	return server, clicks, plans
}

// Run the real SDK and Chromium against a local model double. We never
// read credentials from the user's keychain or contact a remote provider.
func TestRunnerIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_INTEGRATION=1 to run Chromium")
	}
	w := newTestApp(t)
	server, clicks, plans := localModelFixture(t)
	defer server.Close()
	p, err := w.SaveProvider(mockProvider(server.URL+"/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	checks, err := w.CheckModel(t.Context(), p, "", p.Models[0])
	if err != nil || len(checks) != 3 {
		t.Fatal(checks, err)
	}
	for _, c := range checks {
		if !c.Passed {
			t.Error(c)
		}
	}
	gpt := p
	gpt.Protocol = responses
	results, err := w.CheckModel(t.Context(), gpt, "", Model{ID: "gpt-5.5", Family: "gpt-5"})
	if err != nil || len(results) != 3 {
		t.Fatal("Responses check", err)
	}
	for _, result := range results {
		if !result.Passed {
			t.Error(result)
		}
	}
	if err = w.SelectModel("deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	for k, v := range map[string]string{"BASE_URL": p.BaseURL, "NAME": "deepseek-flash", "PROTOCOL": chat, "FAMILY": "deepseek", "API_KEY": demoKey} {
		t.Setenv("MIDSCENE_MODEL_"+k, v)
	}
	if env, err := w.resolve("env"); err != nil || env.Key != demoKey || env.BaseURL != p.BaseURL {
		t.Fatal("env model", err)
	}
	var ids []string
	for _, route := range []string{"/broken", "/test", "/slow"} {
		c, err := w.SaveCase(TestCase{Name: route, URL: server.URL + route, Steps: "点击按钮\n\n检查页面", Expected: "Done"})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, c.ID)
	}
	task, err := w.launch(ids[:2], "headless", false, 1, "", func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	r := w.Current()
	t.Logf("batch %s, report %t, replay %t", r.Status, r.Report, r.Replay)
	if r.Status != "failed" || r.Cases[0].Status != "failed" || r.Cases[1].Status != "passed" || !r.Cases[1].Screenshot || !r.Report || !r.Replay || clicks.Load() != 1 || plans.Load() != 3 {
		t.Errorf("unexpected batch result, clicks %d, plans %d", clicks.Load(), plans.Load())
	}
	runs, err := w.History()
	if err != nil || len(runs) != 1 {
		t.Fatal(err)
	}
	if capture := r.Cases[1].Capture; capture == nil || len(capture.Calls) != 1 || capture.Calls[0].Path != "/clicked" {
		t.Fatalf("AI action missing from flow: %+v", capture)
	}
	if !r.Cases[1].Generated {
		t.Fatal("missing generated script")
	}
	generated, err := w.GeneratedScript(t.Context(), r.ID, 1)
	if err != nil || !strings.Contains(generated, ".click(") {
		t.Fatalf("script %s: %v", generated, err)
	}
	frames, err := w.Replay(t.Context(), r.ID)
	if err != nil || len(frames) == 0 {
		t.Fatal("replay", err)
	}
	for _, frame := range frames {
		if frame.Index != 1 {
			t.Fatalf("frames are not linked to the correct case: %d", frame.Index)
		}
		if frame.Image != "" {
			img, err := w.FrameImage(r.ID, frame.Image)
			if err != nil || !strings.HasPrefix(img, "data:image/") {
				t.Fatal("frame", err)
			}
		}
	}
	if _, err = w.Screenshot(r.ID, 1); err != nil {
		t.Fatal("final screenshot", err)
	}
	if _, err = w.FrameImage(r.ID, "../test"); err == nil {
		t.Fatal("accepted invalid image id")
	}
	checkSecret(t, w.home)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	task, err = w.launch([]string{ids[2], ids[1]}, "headless", false, 1, "env", nil)
	if err != nil {
		t.Fatal(err)
	}
	for len(w.Current().Cases[0].Steps) == 0 {
		select {
		case <-ctx.Done():
			t.Fatal("slow page never started")
		case <-time.After(100 * time.Millisecond):
		}
	}
	w.Stop()
	waitTask(t, task.done)
	r = w.Current()
	if r.Status != "canceled" || r.Cases[1].Status != "canceled" {
		t.Fatal(r)
	}
	// The same Playwright invocation must preserve order when fixtures alternate.
	code := `const expected: string = "Done"
 if (process.env.MIDSCENE_MODEL_API_KEY) throw Error('unexpected credential')
 await page.getByRole('button').click()
 await expect(page.getByRole('button')).toHaveText(expected)`
	first, err := w.SaveCase(TestCase{Name: "脚本 A", URL: server.URL + "/test", Mode: "script", Script: code})
	if err != nil {
		t.Fatal(err)
	}
	last, err := w.SaveCase(TestCase{Name: "脚本 B", URL: server.URL + "/test", Mode: "script", Script: code})
	if err != nil {
		t.Fatal(err)
	}
	plans.Store(0)
	t.Setenv("MIDSCENE_MODEL_FAMILY", "")
	mixed, err := w.launch([]string{first.ID, ids[1], last.ID}, "headless", false, 1, "env", func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, mixed.done)
	r = w.Current()
	if r.Status != "passed" || !r.Replay || !r.Cases[1].Generated || r.Cases[0].Started >= r.Cases[1].Started || r.Cases[1].Started >= r.Cases[2].Started {
		t.Fatalf("mixed order failed %+v", r)
	}
	if fileExists(filepath.Join(mixed.dir, "input.json")) {
		t.Error("temporary inputs retained")
	}
	checkSecret(t, w.home)
}
func waitTask(t *testing.T, done chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(50 * time.Second):
		t.Fatal("task did not finish")
	}
}

func TestScriptIsolationAndTimeout(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_INTEGRATION=1 to run Chromium")
	}
	w := newTestApp(t)
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		fmt.Fprint(rw, "<title>测试</title><button>完成</button>")
	}))
	defer srv.Close()
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	var ids []string
	for i, code := range []string{
		`await page.evaluate(() => localStorage.setItem('test-key','test-data'))`,
		`test.setTimeout(1400)
    await page.waitForTimeout(15000)`,
		`await expect(page.getByRole('button')).toBeVisible()
   expect(await page.evaluate(() => localStorage.getItem('test-key'))).toBeNull()`,
	} {
		c, err := w.SaveCase(TestCase{Mode: "script", Name: fmt.Sprintf("script-%d", i), URL: srv.URL, Script: code})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, c.ID)
	}
	task, err := w.launch(ids, "headless", false, 1, "not-a-configured-provider", func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	r := w.Current()
	if r.Status != "failed" || r.Model != "" || r.Replay || !r.Report || r.Cases[0].Status != "passed" || r.Cases[1].Status != "failed" || r.Cases[2].Status != "passed" {
		t.Fatalf("unexpected script batch %+v", r)
	}
	if !strings.Contains(r.Cases[1].Error, "1400") && !strings.Contains(r.Cases[1].Error, "超时") {
		t.Fatalf("unexpected timeout error %s", r.Cases[1].Error)
	}
}
