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

// Real desktop calls through the private test pipe. Only the native chooser
// and save sheet are replaced with deterministic paths in this isolated home.
type sourceUIDesktop struct {
	*Desktop
	paths []string
	saved atomic.Int32
}

func (d *sourceUIDesktop) ChooseSourceFolders(multiple bool) ([]SourceFolder, error) {
	paths := d.paths
	if !multiple {
		paths = paths[:1]
	}
	return d.client.direct.sourceFolders(paths, true)
}
func (d *sourceUIDesktop) ExportReport(id, format string) (bool, error) {
	r, e := d.RunDetail(id)
	if e != nil {
		return false, e
	}
	r.SuiteName = "演示数据 · 商城下单回归（本地模拟模型）"
	r.Headless = true
	page, _, e := reportBytes(r, format)
	if e != nil {
		return false, e
	}
	if format != "html-source" || !strings.Contains(string(page), "Checkout.vue") || !strings.Contains(string(page), "[1] 订单服务 · src/controller/Orders.java:1") {
		return false, fmt.Errorf("wrong export")
	}
	for _, forbidden := range append([]string{"localLabel", "validateCart()", "createOrder", "deepseek-flash", "127.0.0.1"}, d.paths...) {
		if strings.Contains(string(page), forbidden) {
			return false, fmt.Errorf("unexpected private field in HTML")
		}
	}
	if dir := os.Getenv("WB_UI_SHOTS"); dir != "" {
		if err := writeAtomic(filepath.Join(dir, "source-report-example.html"), page); err != nil {
			return false, err
		}
	}
	d.saved.Add(1)
	return true, nil
}
func TestSourceWorkbenchUI(t *testing.T) {
	if os.Getenv("WORKBENCH_SOURCE_UI") != "1" {
		t.Skip("requires local Playwright Chromium")
	}
	w, desk := apiDesktop(t)
	front, back := t.TempDir(), t.TempDir()
	putSource(t, front, "package.json", `{"dependencies":{"vue":"*"}}`)
	putSource(t, front, "src/components/Checkout.vue", "<template>\n  <button data-testid=\"confirm-order\">提交订单</button>\n</template>\n<script>\nconst localLabel = '提交'\n</script>")
	putSource(t, back, "pom.xml", "<project/>")
	putSource(t, back, "src/controller/Orders.java", "@PostMapping(\"/api/order/create\")\npublic void createOrder() {\n  validateCart();\n}")
	var invoked atomic.Int32
	model := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(data), "Orders.java") || strings.Contains(string(data), "Checkout.vue") {
			t.Error("incorrect selection sent to model")
		}
		invoked.Add(1)
		msg, _ := json.Marshal(SourceConclusion{Overview: "提交订单时接口返回异常。", Cause: "可能与购物车校验有关，请核对服务端日志。", References: []int{1}, Fix: "检查校验失败后的错误处理。", Verify: "分别验证有效和过期购物车。"})
		json.NewEncoder(out).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": string(msg)}}}})
	}))
	defer model.Close()
	p, e := w.SaveProvider(mockProvider(model.URL), demoKey)
	if e != nil {
		t.Fatal(e)
	}
	if err := desk.SelectModel(p.ID + ":deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	c, e := desk.SaveCase(TestCase{Name: "提交订单", Mode: "script", ProjectID: "default", URL: model.URL, Script: "await page.getByTestId('confirm-order').click()"})
	if e != nil {
		t.Fatal(e)
	}
	r := Run{ID: "ui-fixture", Status: "failed", Source: "desktop", Browser: "headless", Report: true, Started: time.Now().UnixMilli(), Duration: 2750, Workers: 1, Cases: []CaseResult{{ID: c.ID, Name: c.Name, Mode: c.Mode, Status: "failed", ProjectID: c.ProjectID, FailureKind: "定位", FailedStep: 1, Duration: 2750, Steps: []Step{{Status: "failed", Text: "点击提交订单", Duration: 2750, At: time.Now().UnixMilli()}}, Error: `locator.getByTestId("confirm-order")`, Capture: &APIFlowCapture{Calls: []ObservedCall{{Step: 1, Method: "POST", Path: "/api/order/create", Status: 500, Elapsed: 788}}}}}}
	saveTestRun(t, w, r)
	host := &sourceUIDesktop{Desktop: desk, paths: []string{front, back}}
	runAPIUI(t, host, model.URL, "sources")
	if invoked.Load() != 1 || host.saved.Load() != 1 {
		t.Fatal("unexpected model/export count", invoked.Load(), host.saved.Load())
	}
}

// Exercise the real Playwright reporter, observed request matching and the
// desktop completion hook without connecting to a model or external site.
func TestSourceBrowserIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_INTEGRATION=1 to run Chromium")
	}
	w := newTestApp(t)
	d := &Desktop{client: &localClient{direct: w}}
	front, back := t.TempDir(), t.TempDir()
	putSource(t, front, "components/Payment.vue", "<button data-testid=\"submit-payment\">确认付款</button>")
	putSource(t, front, "Checkout.tsx", "<strong>订单已确认</strong>")
	putSource(t, back, "order.go", "func MountRoutes() {\n router.POST(\"/api/orders/submit\", submitOrder)\n}")
	setupSources(t, w, d, front, back)
	site := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/orders/submit" {
			out.WriteHeader(500)
			fmt.Fprint(out, "DO_NOT_RETAIN")
			return
		}
		out.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(out, `<button onclick="fetch('/api/orders/submit', {method:'POST'}).then(() => document.querySelector('strong').textContent='提交失败')">提交订单</button><strong>未提交</strong>`)
	}))
	defer site.Close()
	var ids []string
	for i, script := range []string{`await page.getByTestId('submit-payment').click({timeout:1100})`, `await page.getByRole('button').click()
await expect(page.locator('strong')).toHaveText('订单已确认', {timeout:1200})`} {
		c, e := w.SaveCase(TestCase{Name: fmt.Sprintf("checkout-%d", i), ProjectID: "default", Mode: "script", URL: site.URL, Script: script})
		if e != nil {
			t.Fatal(e)
		}
		ids = append(ids, c.ID)
	}
	task, err := w.launch(ids, "headless", false, 1, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	detail := sourceWait(t, w, d, task.run.ID)
	for i, want := range []string{"components/Payment.vue", "order.go"} {
		c := detail.Cases[i]
		rec := lastSource(t, c)
		if c.Status != "failed" || len(rec.Hits) == 0 || rec.Hits[0].Path != want || i == 1 && (len(rec.Hits) < 2 || rec.Hits[1].Path != "Checkout.tsx" || !strings.Contains(rec.Fact, "HTTP 500")) {
			t.Fatalf("%d: expected %s; got %+v from %+v, calls %+v", i, want, rec, c, c.Capture)
		}
	}
}
