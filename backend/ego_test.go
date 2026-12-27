package main

import (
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

// Opt in because ego lite uses the current profile. Only a temporary local
// origin and a model double are used. Never navigate the user's existing tabs.
func TestEgoIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_EGO_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_EGO_INTEGRATION=1 to run installed ego lite")
	}
	w := newTestApp(t)
	var clicks, plans, checks atomic.Int32
	site := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/button":
			out.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(out, `<!doctype html><title>本机测试</title><button style="position:absolute;inset:0;width:100%;height:100%" onclick="this.innerText='Done';fetch('/clicked')">点击完成</button>`)
		case "/clicked":
			clicks.Add(1)
		case "/v1/chat/completions":
			if r.Header.Get("Authorization") != "Bearer "+demoKey {
				out.WriteHeader(401)
				return
			}
			b, _ := io.ReadAll(r.Body)
			body := string(b)
			var content string
			switch {
			case strings.Contains(body, "<action-type>"):
				if plans.Add(1) == 1 {
					content = `<planning>Click</planning><log>Tap</log><action-type>Tap</action-type><action-param-json>{"locate":{"prompt":"点击完成","point":[500,500]}}</action-param-json>`
				} else {
					content = `<planning>Done</planning><complete success="true">Done</complete>`
				}
			case strings.Contains(body, "GUI click grounding"):
				content = "<|point|>[500,500]<|/point|>"
			case strings.Contains(body, "StatementIsTruthy"):
				checks.Add(1)
				content = fmt.Sprintf(`<data-json>{"StatementIsTruthy":%t}</data-json>`, clicks.Load() > 0)
			default:
				t.Error("unexpected model call")
				out.WriteHeader(400)
				return
			}
			out.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(out).Encode(map[string]any{"id": "mock", "model": "deepseek-flash", "object": "chat.completion", "choices": []any{map[string]any{"index": 0, "finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": content}}}, "usage": map[string]int{"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})
		default:
			out.WriteHeader(404)
		}
	}))
	defer site.Close()
	p, err := w.SaveProvider(mockProvider(site.URL+"/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for i, c := range []TestCase{
		{Mode: "ai", Steps: "点击完成按钮", Expected: "页面已显示 Done"},
		{Mode: "script", EgoScript: `await page.snapshot()
  const name: string = 'button'
  await page.click(name)
  assert.equal(await page.evaluate(()=>document.querySelector('button').innerText),'Done')`},
		{Mode: "yaml", YAML: "tasks:\n  - name: 运行本地 YAML\n    flow:\n      - javascript: document.title = '工作台'\n      - recordToReport: 验证完成"},
		{Mode: "script", EgoScript: `await page.waitForFunction(()=>false,undefined,{timeout:30000})`},
		{Mode: "script", EgoScript: `throw new Error('用例中断测试')`},
	} {
		c.Name = fmt.Sprintf("本机 ego %d", i)
		c.URL = site.URL + "/button"
		saved, err := w.SaveCase(c)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, saved.ID)
	}
	batch, err := w.launch(ids[:3], "ego", false, 2, p.ID+":deepseek-flash", func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, batch.done)
	run := w.Current()
	if run.Status != "passed" || !run.Replay || !run.Report || !run.Cases[0].Generated || run.Workers != 2 || clicks.Load() != 2 || checks.Load() != 1 {
		t.Fatalf("unexpected ego result %+v, clicks %d, checks %d", run, clicks.Load(), checks.Load())
	}
	for i, c := range run.Cases {
		if !c.Screenshot || !fileExists(filepath.Join(batch.dir, shotName(i))) {
			t.Fatal("missing ego screenshot", i)
		}
	}
	checkSecret(t, w.home)
	stopped, err := w.launch([]string{ids[4], ids[3], ids[2]}, "ego", false, 1, "no-model", func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	limit := time.Now().Add(25 * time.Second)
	for len(w.Current().Cases[1].Steps) < 3 {
		if time.Now().After(limit) || w.Current().Status != "running" {
			t.Fatalf("second script failed to start %+v", w.Current())
		}
		time.Sleep(100 * time.Millisecond)
	}
	w.Stop()
	waitTask(t, stopped.done)
	run = w.Current()
	if run.Status != "canceled" || run.Cases[0].Status != "failed" || run.Cases[1].Status != "canceled" || run.Cases[2].Status != "canceled" {
		t.Fatalf("stop failed %+v", run)
	}
	assertEgoClosed(t, batch.run.ID)
	assertEgoClosed(t, stopped.run.ID)
}

func assertEgoClosed(t *testing.T, id string) {
	t.Helper()
	// Verify cleanup without inspecting the contents of other task spaces.
	pool := newEgoPool(id, 4)
	result, e := pool.round(t.Context(), `const list = await listTaskSpaces();
 console.log('WB_RESULT=' + list.some(item => spaces.some(s => s.name === item.name)));`)
	if e != nil || result != "false" {
		t.Error("test spaces were not closed", id, e)
	}
}
