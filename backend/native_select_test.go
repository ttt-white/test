package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The browser, the SDK's agent, both fixture entry points and the merged
// reporter are real. Only the final visual assertion gets a model double.
func TestNativeSelectIntegration(t *testing.T) {
	for _, browser := range []string{"headless", "ego"} {
		t.Run(browser, func(t *testing.T) {
			if browser == "ego" && os.Getenv("WORKBENCH_EGO_INTEGRATION") != "1" || browser == "headless" && os.Getenv("WORKBENCH_INTEGRATION") != "1" {
				t.Skip("opt-in browser integration")
			}
			w := newTestApp(t)
			modes := []string{"ai", "yaml"}
			if browser == "ego" {
				modes = append(modes, "ai", "yaml")
			}
			allRequests := make(chan struct{})
			var verified, changed, unexpected atomic.Int32
			site := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/form":
					out.Header().Set("Content-Type", "text/html; charset=utf-8")
					fmt.Fprint(out, `<!doctype html><title>Web form</title>
      <label>Dropdown (select)
        <select name="my-select" onchange="document.querySelector('output').textContent=this.value==='2'?'Received!':'Wrong';fetch('/change?value='+this.value)">
          <option selected>Open this select menu</option><option value="1">One</option>
          <option value="2">Two</option><option value="3">Three</option>
        </select>
      </label>
      <label>Dropdown (datalist)<input list="lists"></label><datalist id="lists"><option value="Two"></datalist>
      <output></output>`)
				case "/change":
					if r.URL.Query().Get("value") == "2" {
						changed.Add(1)
					} else {
						t.Error("selected incorrect value")
					}
				case "/v1/chat/completions":
					b, _ := io.ReadAll(r.Body)
					if r.Header.Get("Authorization") != "Bearer "+demoKey || !strings.Contains(string(b), "StatementIsTruthy") || strings.Contains(string(b), "<action-type>") {
						unexpected.Add(1)
						out.WriteHeader(400)
						return
					}
					// Require all workers to be making a model request at the same
					// time, including the AI and YAML routes on the same origin.
					if int(verified.Add(1)) == len(modes) {
						close(allRequests)
					}
					select {
					case <-allRequests:
					case <-r.Context().Done():
						return
					case <-time.After(15 * time.Second):
						t.Error("model requests did not run concurrently")
						out.WriteHeader(400)
						return
					}
					out.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(out).Encode(map[string]any{"id": "mock", "object": "chat.completion", "model": "deepseek-flash", "choices": []any{map[string]any{"index": 0, "finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": `<data-json>{"StatementIsTruthy":true}</data-json>`}}}})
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
			for i, mode := range modes {
				c := TestCase{Name: fmt.Sprintf("表单填写 %s %d", mode, i), Mode: mode, URL: site.URL + "/form", Steps: "在 Dropdown (select) 中选择 Two", Expected: "页面显示 Received!"}
				if mode == "yaml" {
					c.YAML = "tasks:\n  - name: 选择下拉框\n    flow:\n      - aiAct: " + c.Steps + "\n      - aiAssert: " + c.Expected
				}
				saved, err := w.SaveCase(c)
				if err != nil {
					t.Fatal(err)
				}
				ids = append(ids, saved.ID)
			}
			model := p.ID + ":deepseek-flash"
			if browser == "ego" {
				// Omitting --workers must still run all four AI/YAML requests together.
				if err := w.cli([]string{"--browser", "ego", "--case", strings.Join(ids, ","), "--model", model}); err != nil {
					t.Fatal(err)
				}
			} else {
				task, err := w.launch(ids, browser, false, len(modes), model, func(s string) { t.Log(s) })
				if err != nil {
					t.Fatal(err)
				}
				waitTask(t, task.done)
			}
			result := w.Current()
			if result.Workers != len(modes) || result.Status != "passed" || !result.Replay || !result.Report || int(changed.Load()) != len(modes) || int(verified.Load()) != len(modes) || unexpected.Load() != 0 {
				t.Fatalf("%+v, changes %d checks %d unexpected model calls %d", result, changed.Load(), verified.Load(), unexpected.Load())
			}
			for i := range ids {
				generated, err := w.GeneratedScript(t.Context(), result.ID, i)
				if err != nil || !strings.Contains(generated, `.selectOption({ label: "Two" })`) || !strings.Contains(generated, "Received!") {
					t.Fatalf("generated %s: %v", generated, err)
				}
				if i == 0 && browser == "headless" {
					c, err := w.SaveCase(TestCase{Name: "生成脚本", Mode: "script", URL: site.URL + "/form", Script: generated})
					if err != nil {
						t.Fatal(err)
					}
					rerun, err := w.launch([]string{c.ID}, browser, false, 1, "no-model", nil)
					if err != nil {
						t.Fatal(err)
					}
					waitTask(t, rerun.done)
					if w.Current().Status != "passed" || changed.Load() != 3 {
						t.Fatalf("generated script failed %+v", w.Current())
					}
				}
			}
			checkSecret(t, w.home)
		})
	}
}

func TestPlanningConfigurationError(t *testing.T) {
	var batch task
	const diagnostic = "MIDSCENE_REPLANNING_CYCLE_LIMIT 应为正整数或 unlimited，留空使用模型默认上限"
	batch.apply(event{Type: "error", Text: diagnostic})
	if msg := batch.apply(event{Type: "error", Text: "Error: No tests found"}); msg != "" || batch.run.Error != diagnostic {
		t.Fatal("lost configuration error", batch.run.Error, msg)
	}
}

// A planner that never finishes must still be bounded, even when the runner
// uses a custom provider and a non-native widget falls back to the SDK.
func TestPlanningLimitIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_INTEGRATION=1 to run Chromium")
	}
	w := newTestApp(t)
	t.Setenv("MIDSCENE_REPLANNING_CYCLE_LIMIT", "2")
	var plans atomic.Int32
	site := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/form" {
			out.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(out, `<button role="combobox" style="position:fixed;inset:0">城市</button>`)
			return
		}
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer "+demoKey {
			out.WriteHeader(404)
			return
		}
		b, _ := io.ReadAll(r.Body)
		content := "<|point|>[500,500]<|/point|>"
		if strings.Contains(string(b), "<action-type>") {
			if plans.Add(1) > 3 {
				out.WriteHeader(400)
				return
			}
			content = `<planning>Click</planning><log>Tap</log><action-type>Tap</action-type><action-param-json>{"locate":{"prompt":"城市","point":[500,500]}}</action-param-json>`
		}
		out.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(out).Encode(map[string]any{"id": "mock", "object": "chat.completion", "model": "deepseek-flash", "choices": []any{map[string]any{"index": 0, "finish_reason": "stop", "message": map[string]string{"role": "assistant", "content": content}}}})
	}))
	defer site.Close()
	p, err := w.SaveProvider(mockProvider(site.URL+"/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	c, err := w.SaveCase(TestCase{Mode: "ai", Name: "规划保护", URL: site.URL + "/form", Steps: "在城市中选择北京", Expected: "显示北京"})
	if err != nil {
		t.Fatal(err)
	}
	task, err := w.launch([]string{c.ID}, "headless", false, 1, p.ID+":deepseek-flash", func(s string) { t.Log(s) })
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	r := w.Current()
	// The initial plan is followed by exactly two re-plans.
	if plans.Load() != 3 || r.Status != "failed" || !strings.Contains(r.Cases[0].Error, "2 轮重新规划上限") || !strings.Contains(fmt.Sprint(r.Cases[0].Steps), "2/2 轮") || !r.Replay || !r.Report {
		t.Fatalf("unexpected planning failure %+v plans %d", r, plans.Load())
	}
	checkSecret(t, w.home)
}
