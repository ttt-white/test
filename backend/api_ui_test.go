package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Opt in with MIDSCENE_API_UI=1 go test -count=1 -run '^TestAPIWorkbenchUI$' ./backend
// Only the native window is replaced. The actual generated bindings, desktop
// facade, service, parser, storage, scheduler and reports run together. Calls
// travel over private pipes, never a Vite endpoint or a public RPC listener.
func TestAPIWorkbenchUI(t *testing.T) {
	if os.Getenv("MIDSCENE_API_UI") != "1" {
		t.Skip("requires Playwright Chromium")
	}
	_, desktop := apiDesktop(t)
	var business atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		out.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v3/api-docs":
			fmt.Fprint(out, testAPI3)
			return
		case "/api/v1/orders":
			body, _ := io.ReadAll(r.Body)
			if r.Method != "POST" || r.Header.Get("Authorization") != "Bearer local-value" || !strings.Contains(string(body), "杭州") || r.Header.Get("X-Trace") != "abc" {
				t.Errorf("unexpected imported request")
			}
			out.WriteHeader(201)
		case "/api/v1/orders/42":
			if r.Method != "GET" || r.URL.Query().Get("q") != "second" {
				t.Errorf("unexpected GET parameters")
			}
		case "/manual/a/b":
			body, _ := io.ReadAll(r.Body)
			if r.Method != "PATCH" || r.Header.Get("X-API-Key") != "manual-value" || r.URL.Query().Get("page") != "1" || r.Header.Get("X-Request") != "example" || !strings.Contains(string(body), "1234567890123456789") {
				t.Errorf("unexpected manual request")
			}
			out.Header().Set("X-Debug", "manual")
		case "/slow":
			select {
			case <-r.Context().Done():
			case <-time.After(10 * time.Second):
			}
			return
		default:
			t.Errorf("unexpected test target %s", r.URL.Path)
		}
		business.Add(1)
		fmt.Fprint(out, `{"code":0,"data":{"list":[{"id":42}]},"value":"debug-only-value"}`)
	}))
	defer server.Close()
	env, err := desktop.SaveEnvironment(SiteEnvironment{Name: "本地联调", Mappings: []SiteMapping{{From: "https://dev.example.invalid", To: server.URL}}})
	if err != nil || env.ID == "" {
		t.Fatal(err)
	}
	runAPIUI(t, desktop, server.URL, "requests")
	if business.Load() != 4 {
		t.Fatalf("expected four explicit requests, got %d", business.Load())
	}
}

func TestAPIFlowWorkbenchUI(t *testing.T) {
	if os.Getenv("MIDSCENE_API_UI") != "1" {
		t.Skip("requires Playwright Chromium")
	}
	w := newTestApp(t)
	w.state.Video = "off"
	d := &Desktop{client: &localClient{direct: w}}
	var observed, automated atomic.Int32
	site := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/":
			out.Header().Set("Content-Type", "text/html;charset=utf-8")
			fmt.Fprint(out, `<button onclick="find()">查询</button><script>async function find(){await fetch('/api/orders?page=browser-only');await fetch('/api/order',{method:'POST',body:'browser-body'});await fetch('/api/summary');document.title='done'}</script>`)
			return
		case "/api/orders", "/api/order", "/api/summary":
			if r.Header.Get("Sec-Fetch-Site") != "" {
				observed.Add(1)
			} else {
				n := automated.Add(1)
				body, _ := io.ReadAll(r.Body)
				if n == 1 && (r.URL.Path != "/api/orders" || r.URL.Query().Get("page") != "2") || n == 2 && (r.Method != "POST" || string(body) != `{"id":1}`) || n == 3 && r.URL.Path != "/api/summary" {
					t.Error("wrong order or parameters", n, r.URL.Path)
				}
			}
			out.Header().Set("Content-Type", "application/json")
			if r.Method == "POST" {
				out.WriteHeader(201)
			}
			fmt.Fprint(out, `{"code":0,"msg":"debug-only"}`)
		default:
			http.NotFound(out, r)
		}
	}))
	defer site.Close()
	if _, err := d.SaveCase(TestCase{Name: "订单查询与汇总", URL: site.URL + "/", ProjectID: "default", Mode: "script", Script: `await test.step('查询订单',async()=>{await page.getByRole('button').click();await expect(page).toHaveTitle('done')})`}); err != nil {
		t.Fatal(err)
	}
	runAPIUI(t, d, site.URL, "flow")
	if observed.Load() != 6 || automated.Load() != 3 {
		t.Fatalf("browser sent %d, automated %d", observed.Load(), automated.Load())
	}
}

func TestAPIQualityWorkbenchUI(t *testing.T) {
	if os.Getenv("MIDSCENE_API_UI") != "1" {
		t.Skip("requires Playwright Chromium")
	}
	w := newTestApp(t)
	w.state.Video = "off"
	w.state.Cases = nil
	d := &Desktop{client: &localClient{direct: w}, media: w}
	var hits, orders atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/":
			out.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(out, `<body style="background:white;color:black"><label>订单<input></label><span id="clock">时间</span><script>fetch('/api/items').then(r=>r.json()).then(x=>document.title='结果 '+x.length)</script></body>`)
		case "/api/items":
			hits.Add(1)
			http.NotFound(out, req)
		case "/orders/007", "/orders/008":
			orders.Add(1)
			out.Header().Set("Content-Type", "application/json")
			fmt.Fprint(out, `{"state":"ready"}`)
		default:
			http.NotFound(out, req)
		}
	}))
	defer server.Close()
	web, err := d.SaveCase(TestCase{Name: "订单表单", ProjectID: "default", URL: server.URL + "/", Mode: "script", Script: `await expect(page).toHaveTitle('结果 0'); await page.getByLabel('订单').fill(data.id)`})
	if err != nil {
		t.Fatal(err)
	}
	api := apiFixture(server.URL + "/orders/{id}")
	api.API.Params = []APIParam{{In: "path", Name: "id", Value: "{{data.id}}"}}
	api.API.Assertions = []APIAssertion{{Kind: "equals", Path: "state", Value: "ready"}}
	if _, err = d.SaveCase(api); err != nil {
		t.Fatal(err)
	}
	if _, err = d.SaveSuite(Suite{Name: "订单回归", Workers: 2, Browser: "headless", CaseIDs: []string{web.ID}}); err != nil {
		t.Fatal(err)
	}
	runAPIUI(t, d, server.URL, "quality")
	lib := w.Library()
	if len(lib.Datasets) != 1 || len(lib.Cases) != 2 || lib.Cases[1].DatasetID != lib.Datasets[0].ID || lib.Cases[0].DatasetID != lib.Datasets[0].ID || lib.Cases[1].Owner != "研发" || orders.Load() != 2 || hits.Load() != 0 {
		t.Fatal("unexpected shared data, request count or mock", lib, orders.Load(), hits.Load())
	}
}
func runAPIUI(t *testing.T, desktop any, origin, mode string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "scripts/check-api-workbench.mjs", origin, mode)
	cmd.Dir = projectRoot()
	cmd.Stderr = os.Stderr
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	var workers sync.WaitGroup
	var mu sync.Mutex
	calls := bufio.NewScanner(output)
	calls.Buffer(make([]byte, 64<<10), 32<<20)
	allowed := strings.Fields("Board BoardChanges RuntimeStatus Environment InitializeLimit Library HistoryPage RecentResults RunDetail APIFlow SaveAPIFlow SaveAPIFlowSites CaseVersions PreviewAPIDocument ImportAPICases SaveCase ManageAPISecret PreviewAPIRequest SendAPIRequest CancelAPIRequest PreviewRun StartRun StopRun SaveSuite Diagnose Insights Quality Coverage Search")
	if mode == "trial" || mode == "trial-goal" {
		allowed = append(allowed, "GeneratedScript", "ExportPlaywright", "ExportYAML", "VideoUsage", "SaveRunSettings")
	}
	if mode == "computer" {
		allowed = append(allowed, "ComputerApps", "ComputerRead", "ComputerAct", "ComputerClose")
	}
	if mode == "quality" {
		allowed = append(allowed, strings.Fields("SaveDataset DeleteDataset SaveSharedStep UpdateSharedStep UpdateCaseMetadata Screenshot VisualImage ApproveVisual VideoUsage SaveRunSettings")...)
	}
	if mode == "sources" {
		allowed = append(allowed, strings.Fields("SaveProject SaveProjectSources CheckSourceFolders ChooseSourceFolders SourceContext AnalyzeSource PreviewSourceAI ConfirmSourceAI ExportReport")...)
	}
	for calls.Scan() {
		var call struct {
			ID   int
			Name string
			Args []json.RawMessage
		}
		if err = json.Unmarshal(calls.Bytes(), &call); err != nil || !slices.Contains(allowed, call.Name) {
			cancel()
			t.Errorf("unexpected test call %q", call.Name)
			break
		}
		method := reflect.ValueOf(desktop).MethodByName(call.Name)
		if !method.IsValid() || method.Type().NumIn() != len(call.Args) {
			cancel()
			t.Errorf("invalid binding %s", call.Name)
			break
		}
		args := make([]reflect.Value, len(call.Args))
		for i, raw := range call.Args {
			v := reflect.New(method.Type().In(i))
			if err = json.Unmarshal(raw, v.Interface()); err != nil {
				t.Fatal(err)
			}
			args[i] = v.Elem()
		}
		workers.Go(func() {
			reply := method.Call(args)
			data := map[string]any{"id": call.ID}
			if e := reply[len(reply)-1].Interface(); e != nil {
				data["error"] = e.(error).Error()
			} else if len(reply) > 1 {
				data["value"] = reply[0].Interface()
			}
			mu.Lock()
			defer mu.Unlock()
			_ = json.NewEncoder(input).Encode(data)
		})
	}
	workers.Wait()
	_ = input.Close()
	if err = cmd.Wait(); err != nil {
		t.Fatal(err, calls.Err())
	}
}
