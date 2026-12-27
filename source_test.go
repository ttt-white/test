package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func putSource(t *testing.T, dir, path, body string) {
	t.Helper()
	file := filepath.Join(dir, path)
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
}
func setupSources(t *testing.T, w *Workbench, d *Desktop, paths ...string) SourceRule {
	t.Helper()
	chosen, err := w.sourceFolders(paths, true)
	if err != nil {
		t.Fatal(err)
	}
	for i := range chosen {
		chosen[i].Alias = fmt.Sprintf("工程%d", i+1)
	}
	_, err = d.SaveProjectSources(w.Library().Projects[0], "", SourceRule{Mode: "own", Auto: true, Folders: chosen})
	if err != nil {
		t.Fatal(err)
	}
	return w.Library().Sources["default"]
}
func sourceWait(t *testing.T, w *Workbench, d *Desktop, id string) Run {
	t.Helper()
	done := make(chan struct{})
	go func() { w.source.wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(8 * time.Second):
		t.Fatal("source task timeout")
	}
	r, err := d.RunDetail(id)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range r.Cases {
		if v := c.SourceDetails; v != nil && (v.Message != "" || v.Running) {
			t.Fatal(v)
		}
	}
	return r
}
func lastSource(t *testing.T, c CaseResult) SourceDiagnosis {
	t.Helper()
	if c.SourceDetails == nil || len(c.SourceDetails.Records) == 0 {
		t.Fatalf("missing diagnosis: %#v", c.SourceDetails)
	}
	return c.SourceDetails.Records[len(c.SourceDetails.Records)-1]
}
func readSourceArtifact(t *testing.T, dir, file string) string {
	t.Helper()
	b, e := os.ReadFile(filepath.Join(dir, file))
	if e != nil {
		t.Fatal(e)
	}
	return string(b)
}

func TestSourceProjectPermissions(t *testing.T) {
	w, d := apiDesktop(t)
	front, back := t.TempDir(), t.TempDir()
	putSource(t, front, "package.json", `{"dependencies":{"vue":"*"}}`)
	putSource(t, back, "go.mod", "module test")
	rule := setupSources(t, w, d, front, back)
	folders, err := d.CheckSourceFolders([]string{rule.Folders[0].ID, rule.Folders[1].ID})
	if err != nil || folders[0].Info.Kind != "Vue" || folders[1].Info.Kind != "Go" {
		t.Fatal(folders, err)
	}
	if _, err = d.CheckSourceFolders([]string{front}); err == nil {
		t.Fatal("raw path accepted")
	}
	if _, err = d.SaveProjectSources(Project{Name: "forged"}, "", SourceRule{Mode: "own", Folders: []SourceFolder{{ID: "fake", Path: front, Alias: "伪造"}}}); err == nil || len(w.Library().Projects) != 1 {
		t.Fatal("forged grant or partial save")
	}
	child, err := d.SaveProject(Project{ParentID: "default", Name: "子组"}, "")
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := d.SaveProject(Project{ParentID: child.ID, Name: "下级"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if w.Library().sourceRule(leaf.ID).Revision != rule.Revision {
		t.Fatal("inheritance")
	}
	if _, err = d.SaveProjectSources(child, "", SourceRule{Mode: "off"}); err != nil || w.Library().sourceRule(leaf.ID).Mode != "off" {
		t.Fatal("opt-out", err)
	}
	own := w.Library().Sources[child.ID]
	own.Mode = "own"
	own.Folders, err = w.sourceFolders([]string{back}, true)
	if err != nil {
		t.Fatal(err)
	}
	own.Folders[0].Path = front // forged path must not redirect the native grant
	if _, err = d.SaveProjectSources(child, "", own); err != nil {
		t.Fatal(err)
	}
	if got := w.Library().sourceRule(leaf.ID); got.Auto || got.Folders[0].Identity != rule.Folders[1].Identity {
		t.Fatal(got)
	}
	if _, err = d.SaveProjectSources(child, "", own); err == nil {
		t.Fatal("stale rule accepted")
	}
	before := w.Library()
	b, _ := json.Marshal(before.assetBackup())
	if bytes.Contains(b, []byte("sources")) || bytes.Contains(b, []byte(front)) {
		t.Fatal("backup leaked sources")
	}
	reloaded, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	defer reloaded.shutdown()
	if len(reloaded.Library().sourceRule(leaf.ID).Folders) != 1 || len(reloaded.Library().Sources["default"].Folders) != 2 {
		t.Fatal("restart lost folders")
	}
	leaf.ParentID = "default"
	if _, err = d.SaveProject(leaf, ""); err != nil || w.Library().sourceRule(leaf.ID).Revision != rule.Revision {
		t.Fatal("moved child", err)
	}
	if err = d.DeleteProject(child.ID); err != nil || !fileExists(filepath.Join(back, "go.mod")) || w.Library().Sources[child.ID].Mode != "" || before.Sources[child.ID].Mode != "own" {
		t.Fatal(err, "deleted source, retained permission or mutated previous snapshot")
	}
	if _, err = d.SaveProjectSources(w.Library().Projects[0], "", SourceRule{Mode: "inherit", Revision: rule.Revision}); err != nil || len(w.Library().Sources) != 0 {
		t.Fatal("unlink", err)
	}
}

func TestSourceReadBoundaryAndIndex(t *testing.T) {
	dir, outside := t.TempDir(), t.TempDir()
	putSource(t, outside, "private.js", "export const secretMarker = true")
	for _, p := range []string{".env", ".env.dev.json", ".git/HEAD", "creds/secrets.ts", "credentials.json", "api-key.ts", ".config/private.ts", "vendor/sample.go", "node_modules/ok.ts", "dist/compiled.js", "out/other.vue", "web.min.js", "id_rsa", "key.pem", "cache/order.py", "app.keystore", "src/secret.key", "sample.bin", "src/binary.js", "secret.config.json"} {
		putSource(t, dir, p, "secretMarker")
	}
	putSource(t, dir, "src/binary.js", "binary\x00bad")
	putSource(t, dir, "private.ts", "-----BEGIN PRIVATE KEY-----\nnot-real")
	putSource(t, dir, "big.go", strings.Repeat("a", sourceFileLimit+1))
	putSource(t, dir, "src/checkout.ts", "function namedCheckout() {\nreturn '提交订单';\n}")
	if err := os.Symlink(outside, filepath.Join(dir, "linked")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "private.js"), filepath.Join(dir, "bad.ts")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("src", filepath.Join(dir, "internal")); err != nil {
		t.Fatal(err)
	}
	f, e := newSourceFolder(dir)
	if e != nil {
		t.Fatal(e)
	}
	root, e := f.open()
	if e != nil {
		t.Fatal(e)
	}
	defer root.Close()
	for _, path := range []string{"../private.js", "/etc/test.go", "linked/private.js", "bad.ts", "internal/checkout.ts", ".git/HEAD", "api-key.ts", "private.ts", "src/binary.js"} {
		if _, _, e := readSource(root, path); e == nil {
			t.Fatal(path)
		}
	}
	first, e := sourceIndexFolder(t.Context(), f, nil, new(sourceBudget))
	if e != nil || len(first.files) != 1 {
		t.Fatal(e, first.files)
	}
	next, e := sourceIndexFolder(t.Context(), f, first, new(sourceBudget))
	if e != nil || next.files[0] != first.files[0] {
		t.Fatal("missing reuse", e)
	}
	putSource(t, dir, "src/checkout.ts", "// Updated file")
	next, e = sourceIndexFolder(t.Context(), f, first, new(sourceBudget))
	if e != nil || next.files[0] == first.files[0] {
		t.Fatal("outdated index", e)
	}
	partial, e := sourceIndexFolder(t.Context(), f, nil, &sourceBudget{files: sourceFileCount})
	if e != nil || !partial.partial || len(partial.files) > 0 {
		t.Fatal("limits", e)
	}
	// Windows keeps an opened directory in use until its root handle closes.
	root.Close()
	if err := os.Rename(dir, dir+"-old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, dir); err != nil {
		t.Fatal(err)
	}
	if _, e = f.open(); e == nil {
		t.Fatal("replacement symlink accepted")
	}
}

func TestSourceGitDoesNotRunProjectCommands(t *testing.T) {
	dir := t.TempDir()
	gitExe, env := sourceGitTool()
	if gitExe == "" {
		t.Skip("Git is not installed")
	}
	git := func(args ...string) {
		cmd := exec.Command(gitExe, args...)
		cmd.Dir = dir
		cmd.Env = append(env, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL="+os.DevNull, "HOME="+t.TempDir())
		if b, e := cmd.CombinedOutput(); e != nil {
			t.Fatal(e, string(b))
		}
	}
	git("init", "-q")
	putSource(t, dir, "a.ts", "const findOrder = true\n")
	git("add", "a.ts")
	git("-c", "user.email=example@localhost", "-c", "user.name=Tester", "commit", "-qm", "fixture")
	git("config", "core.fsmonitor", "touch unexpected")
	git("config", "filter.sideeffect.clean", "touch unexpected; cat")
	f, e := newSourceFolder(dir)
	if e != nil {
		t.Fatal(e)
	}
	v := f.inspect(t.Context())
	if len(v.Commit) != 40 || v.Worktree != "干净" {
		t.Fatal(v)
	}
	putSource(t, dir, ".gitattributes", "*.ts filter=sideeffect\n")
	putSource(t, dir, "a.ts", "const findOrder = false\n")
	after := f.inspect(t.Context())
	if after.Commit != v.Commit || after.Worktree != "有修改" || fileExists(filepath.Join(dir, "unexpected")) {
		t.Fatal(after)
	}
}

func TestSourceSearchEvidence(t *testing.T) {
	w, d := apiDesktop(t)
	front, back := t.TempDir(), t.TempDir()
	putSource(t, front, "components/Submit.vue", "<template>\n<button data-testid=\"checkout-submit\">提交订单</button>\n</template>")
	putSource(t, front, "src/loader.ts", "function dispatchOrder() {\n  return payment.request()\n}")
	putSource(t, back, "src/OrderController.java", "@PostMapping(\"/api/order/create\")\npublic void createOrder() {\n return;\n}")
	putSource(t, back, "src/Response.go", "type Response struct {\n AvailableStock int\n}")
	putSource(t, back, "src/errors.py", "raise OrderException('E_STOCK_MISSING')")
	r := Run{ID: "web-source", Source: "timed", Report: true, Status: "failed", Browser: "headless", Cases: []CaseResult{
		{ID: "data-row-1", BaseID: "original", FailureKind: "定位", Error: `locator.getByTestId("checkout-submit")`},
		{ID: "data-row-2", BaseID: "original", FailureKind: "断言", Error: "Expected: 提交订单"},
		{ID: "row-3", FailureKind: "脚本", Error: "TypeError: undefined at loader.ts:2:17"},
		{ID: "row-4", FailureKind: "超时", FailedStep: 2, Steps: []Step{{Status: "passed"}, {Status: "failed", Text: "等待响应"}}, Capture: &APIFlowCapture{Calls: []ObservedCall{{Step: 1, Method: "POST", Path: "/api/order/create", Status: 500, Elapsed: 500}}}},
		{ID: "row-5", Mode: "api", FailureKind: "接口断言", FailedStep: 1, Steps: []Step{{Status: "failed", Text: "字段存在 · data.availableStock"}}, API: &APIStats{Method: "GET", URL: "https://example.com/missing"}},
		{ID: "row-6", FailureKind: "脚本", Error: "E_STOCK_MISSING"},
		{ID: "row-7", FailureKind: "模型", Error: "E_STOCK_MISSING"},
		{ID: "row-8", FailureKind: "断言", Error: "500"},
		{ID: "row-9", Status: "passed"},
	}}
	for i := range r.Cases {
		c := &r.Cases[i]
		c.ProjectID = "default"
		if c.Status == "" {
			c.Status = "failed"
		}
	}
	setupSources(t, w, d, front, back)
	dir := saveTestRun(t, w, r)
	if e := w.startSource(r, w.Library(), ""); e != nil {
		t.Fatal(e)
	}
	result := sourceWait(t, w, d, r.ID)
	for i, want := range []string{"Submit.vue", "Submit.vue", "loader.ts", "OrderController.java", "Response.go", "errors.py", "", ""} {
		got := lastSource(t, result.Cases[i])
		if want == "" {
			if len(got.Hits) > 0 {
				t.Fatal(i, got)
			}
			continue
		}
		if got.Manual || len(got.Hits) == 0 || filepath.Base(got.Hits[0].Path) != want {
			t.Fatalf("case %d, want %s, got %+v", i, want, got)
		}
		if i == 2 && (got.Hits[0].Line != 2 || got.Hits[0].Symbol != "dispatchOrder") {
			t.Fatal(got)
		}
	}
	if result.Cases[8].SourceDetails != nil {
		t.Fatal("processed passed case")
	}
	if !strings.Contains(readSourceArtifact(t, dir, "index.html"), "源码排查") {
		t.Fatal("missing report")
	}
	for _, source := range []string{"cli", "mcp", "e2e"} {
		r.Source = source
		if e := w.startSource(r, w.Library(), ""); e == nil {
			t.Fatal(source)
		}
	}
}

func TestSourceAutomaticAPIReportAndExport(t *testing.T) {
	w, d := apiDesktop(t)
	dir := t.TempDir()
	for i := range 9 {
		putSource(t, dir, fmt.Sprintf("src/F%d.ts", i), "// private line\nserver.post('/api/orders/create', handleOrder)\n")
	}
	setupSources(t, w, d, dir)
	site := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) { rw.WriteHeader(500); fmt.Fprint(rw, "PRIVATE_BODY") }))
	defer site.Close()
	api := apiFixture(site.URL + "/api/orders/create?foo=PRIVATE_QUERY")
	api.API.Method = "POST"
	row, err := w.SaveCase(api)
	if err != nil {
		t.Fatal(err)
	}
	raw := waitAPIRun(t, w, launchAPI(t, d, LaunchRequest{Browser: "api", CaseIDs: []string{row.ID}, Workers: 1}).ID)
	if raw.Status != "failed" || raw.Cases[0].SourceDetails != nil || raw.Cases[0].API.Status != 500 || raw.Model != "" {
		t.Fatal(raw)
	}
	detail := sourceWait(t, w, d, raw.ID)
	result := lastSource(t, detail.Cases[0])
	if result.Manual || len(result.Hits) != 5 || result.Hits[0].Path != "src/F0.ts" || result.Hits[0].Line != 2 || !strings.Contains(result.Hits[0].Reason, "请求方法") {
		t.Fatalf("wrong rank: %+v", result)
	}
	root := filepath.Join(w.home, "runs", raw.ID)
	original := readSourceArtifact(t, root, "result.json")
	if strings.Contains(original, "sourceDetails") || strings.Contains(readSourceArtifact(t, root, "summary.json"), "src/F") {
		t.Fatal("changed original result")
	}
	for _, name := range []string{"source-diagnosis.json", "index.html"} {
		data := readSourceArtifact(t, root, name)
		if !strings.Contains(data, "src/F0.ts") {
			t.Fatal(name, data)
		}
		for _, s := range []string{dir, "PRIVATE_BODY", "PRIVATE_QUERY", "handleOrder", "private line"} {
			if strings.Contains(data, s) {
				t.Fatal("private content", name, s)
			}
		}
	}
	for _, format := range []string{"html", "junit", "summary", "html-source"} {
		data, _, e := reportBytes(detail, format)
		if e != nil || bytes.Contains(data, []byte("src/F0.ts")) != (format == "html-source") || bytes.Contains(data, []byte(result.Hits[0].Checksum)) || bytes.Contains(data, []byte(dir)) || bytes.Contains(data, []byte("handleOrder")) {
			t.Fatal(format, string(data), e)
		}
	}
	ref := SourceRef{raw.ID, row.ID, result.ID}
	snippet, e := d.SourceContext(ref, 1)
	if e != nil || snippet.Line != 2 || !strings.Contains(snippet.Lines[1], "handleOrder") {
		t.Fatal(snippet, e)
	}
	putSource(t, dir, "src/F0.ts", "// changed\n")
	if _, e = d.SourceContext(ref, 1); e == nil {
		t.Fatal("stale snippet")
	}
	if e = d.AnalyzeSource(raw.ID, row.ID); e != nil {
		t.Fatal(e)
	}
	again := sourceWait(t, w, d, raw.ID)
	latest := lastSource(t, again.Cases[0])
	if len(again.Cases[0].SourceDetails.Records) != 2 || latest.Hits[0].Path != "src/F1.ts" || !latest.Manual || readSourceArtifact(t, root, "result.json") != original {
		t.Fatal("lost history", latest)
	}
	if e = makeReport(root, raw); e != nil || !strings.Contains(readSourceArtifact(t, root, "index.html"), "src/F1.ts") {
		t.Fatal("report rebuild", e)
	}
	w2, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	defer w2.shutdown()
	detail, e = w2.sourceDetail(raw.ID)
	if e != nil || lastSource(t, detail.Cases[0]).ID != latest.ID {
		t.Fatal("lost sidecar on restart")
	}
}

func TestSourceAIConfirmationAndPrivacy(t *testing.T) {
	w, d := apiDesktop(t)
	dir := t.TempDir()
	content := "const password = 'SECRET_LOCAL'\nfunction processOrder() {\n  alert('支付失败')\n}\n"
	putSource(t, dir, "a.ts", content)
	putSource(t, dir, "b.ts", "// UNCHECKED_MARKER\nalert('支付失败')\n")
	setupSources(t, w, d, dir)
	var calls atomic.Int32
	var noQuota atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		attempt := calls.Add(1)
		if noQuota.Load() {
			out.WriteHeader(429)
			return
		}
		data, _ := io.ReadAll(r.Body)
		body := string(data)
		if r.URL.Path != "/chat/completions" || !strings.Contains(body, "processOrder") || strings.Contains(body, "SECRET_LOCAL") || strings.Contains(body, "UNCHECKED_MARKER") || strings.Contains(body, "b.ts") || strings.Contains(body, dir) || strings.Contains(body, demoKey) {
			t.Errorf("wrong model payload %s", body)
		}
		result := SourceConclusion{Overview: "支付提示异常", Cause: "可能在错误分支触发了提示。", References: []int{1}, Fix: "检查返回值处理", Verify: "覆盖支付成功和失败两种结果"}
		if attempt > 1 {
			result.Verify = "覆盖异常分支和 401/403 响应"
		}
		b, _ := json.Marshal(result)
		json.NewEncoder(out).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"content": string(b)}}}})
	}))
	defer server.Close()
	p, e := w.SaveProvider(mockProvider(server.URL), demoKey)
	if e != nil {
		t.Fatal(e)
	}
	if err := w.SelectModel(p.ID + ":deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	testID := w.Library().Cases[0].ID
	raw := Run{ID: "manual", Browser: "headless", Source: "desktop", Status: "failed", Report: true, Cases: []CaseResult{{ID: testID, Status: "failed", Mode: "script", ProjectID: "default", FailureKind: "断言", Error: "Expected: 支付失败"}}}
	root := saveTestRun(t, w, raw)
	if e = d.AnalyzeSource(raw.ID, testID); e != nil {
		t.Fatal(e)
	}
	detail := sourceWait(t, w, d, raw.ID)
	analysis := lastSource(t, detail.Cases[0])
	if len(analysis.Hits) != 2 {
		t.Fatal(analysis)
	}
	ref := SourceRef{raw.ID, testID, analysis.ID}
	preview := func() SourcePreview {
		t.Helper()
		p, e := d.PreviewSourceAI(ref)
		if e != nil || p.Key == "" || p.BaseURL != server.URL || len(p.Snippets) != 2 || strings.Contains(strings.Join(p.Snippets[0].Lines, ""), "SECRET_LOCAL") {
			t.Fatal(p, e)
		}
		return p
	}
	if e = d.ConfirmSourceAI(ref, "", []int{1}); e == nil {
		t.Fatal("missing consent accepted")
	}
	pr := preview()
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{3}); e == nil {
		t.Fatal("unseen snippet accepted")
	}
	pr = preview()
	putSource(t, dir, "a.ts", content+"// change")
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{1}); e == nil {
		t.Fatal("source change")
	}
	putSource(t, dir, "a.ts", content)
	pr = preview()
	if e = d.SelectModel(p.ID + ":other"); e != nil {
		t.Fatal(e)
	}
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{1}); e == nil {
		t.Fatal("model change")
	}
	pr = preview()
	if calls.Load() != 0 {
		t.Fatal("model request before consent")
	}
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{1}); e != nil {
		t.Fatal(e)
	}
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{1}); e == nil || calls.Load() != 1 {
		t.Fatal("receipt reused")
	}
	detail, e = d.RunDetail(raw.ID)
	if e != nil {
		t.Fatal(e)
	}
	if ai := lastSource(t, detail.Cases[0]).AI; ai == nil || ai.Model != "other" || !slices.Equal(ai.References, []int{1}) {
		t.Fatal(ai)
	}
	for _, name := range []string{"index.html", "source-diagnosis.json"} {
		data := readSourceArtifact(t, root, name)
		if !strings.Contains(data, "检查返回值处理") || strings.Contains(data, "SECRET_LOCAL") || strings.Contains(data, "UNCHECKED_MARKER") || strings.Contains(data, "alert(") || strings.Contains(data, dir) {
			t.Fatal(name, "invalid diagnosis")
		}
	}
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true})
	for _, op := range []string{"list_projects", "list_runs", "get_run", "diagnose_run", "get_run_logs", "search_workbench"} {
		for _, via := range []string{"mcp", "cli"} {
			out, err := w.agent(via, agentInput{Op: op, RunID: raw.ID})
			b, _ := json.Marshal(out)
			if err != nil || bytes.Contains(b, []byte("a.ts")) || bytes.Contains(b, []byte("检查返回值处理")) || bytes.Contains(b, []byte(dir)) || bytes.Contains(b, []byte("sourceDetails")) {
				t.Fatal(op, err, string(b))
			}
		}
	}
	if _, err := w.agent("cli", agentInput{Op: "source.context"}); err == nil {
		t.Fatal("agent source read")
	}
	if e = d.AnalyzeSource(raw.ID, testID); e != nil {
		t.Fatal(e)
	}
	latest := lastSource(t, sourceWait(t, w, d, raw.ID).Cases[0])
	noQuota.Store(true)
	pr = preview()
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{1}); e == nil || !strings.Contains(e.Error(), "429") {
		t.Fatal("model failure hidden", e)
	}
	after, e := d.RunDetail(raw.ID)
	if e != nil || len(after.Cases[0].SourceDetails.Records) != 2 || after.Cases[0].SourceDetails.Records[0].AI == nil {
		t.Fatal("model error replaced earlier result", e)
	}
	noQuota.Store(false)
	pr = preview()
	if e = d.ConfirmSourceAI(ref, pr.Key, []int{1}); e != nil {
		t.Fatal(e)
	}
	after, e = d.RunDetail(raw.ID)
	if e != nil {
		t.Fatal(e)
	}
	records := after.Cases[0].SourceDetails.Records
	if len(records) != 3 || records[2].ID != latest.ID || records[2].AI != nil || records[1].ID != ref.RecordID || records[0].AI == nil || records[1].AI == nil || records[0].AI.Verify == records[1].AI.Verify || strings.Contains(readSourceArtifact(t, root, "index.html"), "401、403") {
		t.Fatal("old AI retry superseded newest scan", records)
	}
}

func TestSourceResponsesRejectUnsupportedCitations(t *testing.T) {
	var mode atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/responses" {
			t.Error("wrong protocol")
		}
		answer := SourceConclusion{Overview: "订单验证异常", Cause: "需检查业务返回", References: []int{2}, Fix: "调整处理逻辑", Verify: "复测"}
		switch mode.Load() {
		case 1:
			answer.Cause = "See Fake.ts:99"
		case 2:
			answer.References = []int{1}
		case 3:
			answer.Verify = "/Users/fake/local/path"
		case 4:
			answer.Overview = "password = leaked"
		case 5:
			out.WriteHeader(429)
			return
		case 6:
			answer.Verify = "检查 Bad.scala:88"
		case 7:
			answer.Cause = "参考片段 8"
		}
		data, _ := json.Marshal(answer)
		json.NewEncoder(out).Encode(map[string]any{"output": []any{map[string]any{"type": "message", "content": []any{map[string]any{"type": "output_text", "text": string(data)}}}}})
	}))
	defer server.Close()
	for i := range 8 {
		mode.Store(int32(i))
		_, err := sourceRequest(context.Background(), connection{BaseURL: server.URL, Key: demoKey, Name: "demo", Protocol: responses}, "test", []SourceSnippet{{Number: 2}})
		if i == 0 && err != nil || i > 0 && i != 5 && !errors.Is(err, invalidConclusion) || i == 5 && err == nil {
			t.Fatal(i, err)
		}
	}
}

func TestSourceManualOnlyCleanupAndRevocation(t *testing.T) {
	w, d := apiDesktop(t)
	dir := t.TempDir()
	putSource(t, dir, "Order.ts", "const submitOrder = '订单已创建'")
	rule := setupSources(t, w, d, dir)
	lib, err := localCall[Workspace](d.client, "library", desktopArgs{})
	if err != nil || lib.Sources != nil {
		t.Fatal("CLI library exposed source grants", err)
	}
	lib, err = d.Library()
	if err != nil || len(lib.Sources) != 1 {
		t.Fatal("desktop missing grant", err)
	}
	project := lib.Projects[0]
	rule.Auto = false
	if _, err = d.SaveProjectSources(project, "", rule); err != nil {
		t.Fatal(err)
	}
	r := Run{ID: "manual-recording", Source: "desktop", Report: true, Started: 10, Status: "failed", Cases: []CaseResult{{ID: "checkout", Mode: "script", Status: "failed", ProjectID: project.ID, Video: "webm", Error: "Expected: 订单已创建"}}}
	root := saveTestRun(t, w, r)
	putSource(t, root, "case-0.webm", "clip")
	if err = w.startSource(r, w.Library(), ""); err == nil || w.source.busy() {
		t.Fatal("auto diagnosis should be off")
	}
	if err = d.AnalyzeSource(r.ID, "checkout"); err != nil {
		t.Fatal(err)
	}
	original := lastSource(t, sourceWait(t, w, d, r.ID).Cases[0])
	if !original.Manual || len(original.Hits) != 1 {
		t.Fatal(original)
	}
	v, err := d.VideoUsage(11, false)
	if err != nil || v.Eligible != 1 {
		t.Fatal(err, v)
	}
	if _, err = d.CleanVideos(11, false, v.PreviewKey); err != nil {
		t.Fatal(err)
	}
	got, err := d.RunDetail(r.ID)
	if err != nil || lastSource(t, got.Cases[0]).ID != original.ID || got.Cases[0].Video != "" || fileExists(filepath.Join(root, "case-0.webm")) || !strings.Contains(readSourceArtifact(t, root, "index.html"), "Order.ts") || strings.Contains(readSourceArtifact(t, root, "result.json"), "sourceDetails") {
		t.Fatal("recording cleanup corrupted diagnosis", err)
	}
	if err = os.Rename(dir, dir+"-moved"); err != nil {
		t.Fatal(err)
	}
	if err = d.AnalyzeSource(r.ID, "checkout"); err != nil {
		t.Fatal(err)
	}
	unavailable := lastSource(t, sourceWait(t, w, d, r.ID).Cases[0])
	if len(unavailable.Hits) != 0 || len(unavailable.Versions) != 1 || unavailable.Versions[0].State != "不可用" || !strings.Contains(unavailable.Summary, "定位信息不足") {
		t.Fatal(unavailable)
	}
	if err = os.Rename(dir+"-moved", dir); err != nil {
		t.Fatal(err)
	}
	if err = d.AnalyzeSource(r.ID, "checkout"); err != nil {
		t.Fatal(err)
	}
	sourceWait(t, w, d, r.ID)
	if len(w.source.indexes) != 1 {
		t.Fatal("lost incremental index")
	}
	rule = w.Library().Sources[project.ID]
	if _, err = d.SaveProjectSources(project, "", SourceRule{Revision: rule.Revision, Mode: "off"}); err != nil {
		t.Fatal(err)
	}
	if len(w.source.indexes) != 0 {
		t.Fatal("revoked cache retained")
	}
	if _, err = d.CheckSourceFolders([]string{rule.Folders[0].ID}); err == nil {
		t.Fatal("revoked choice retained")
	}
	if _, err = d.SourceContext(SourceRef{r.ID, "checkout", original.ID}, 1); err == nil {
		t.Fatal("read after revoke")
	}
	if err = d.AnalyzeSource(r.ID, "checkout"); err == nil {
		t.Fatal("scan after revoke")
	}
	got, err = d.RunDetail(r.ID)
	if err != nil || got.Cases[0].SourceDetails.Available || len(got.Cases[0].SourceDetails.Records) != 3 {
		t.Fatal("revocation lost history", err)
	}
}

func TestSourceSchedulerIndependence(t *testing.T) {
	w, d := apiDesktop(t)
	dir := t.TempDir()
	putSource(t, dir, "Orders.ts", "router.get('/orders', handler)")
	rule := setupSources(t, w, d, dir)
	if err := d.SaveRunSettings(RunSettings{Workers: 1, Video: "off"}); err != nil {
		t.Fatal(err)
	}
	// Occupy only the source worker, making the queued state deterministic even on fast disks.
	w.source.ctx, w.source.stop = context.WithCancel(context.Background())
	w.source.running = map[sourceKey]bool{}
	w.source.notices = map[sourceKey]string{}
	w.source.scanner = make(chan struct{}, 1)
	w.source.scanner <- struct{}{}
	started := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/wait" {
			close(started)
			<-req.Context().Done()
			return
		}
		rw.WriteHeader(500)
	}))
	defer server.Close()
	launch := func(path string) Run {
		t.Helper()
		row, err := w.SaveCase(apiFixture(server.URL + path))
		if err != nil {
			t.Fatal(err)
		}
		return launchAPI(t, d, LaunchRequest{Browser: "api", Workers: 1, CaseIDs: []string{row.ID}})
	}
	failed := waitAPIRun(t, w, launch("/orders").ID)
	first := failed.Cases[0]
	if !w.source.busy() || w.board().Used != 0 {
		t.Fatal("source scanner consumed test slots")
	}
	if e := d.AnalyzeSource(failed.ID, first.ID); e == nil {
		t.Fatal("duplicate scan accepted")
	}
	detail, e := d.RunDetail(failed.ID)
	if e != nil || detail.Cases[0].SourceDetails == nil || !detail.Cases[0].SourceDetails.Running || !detail.Report {
		t.Fatal("original result unavailable while scanning", e)
	}
	waiting := launch("/wait")
	select {
	case <-started:
	case <-time.After(4 * time.Second):
		t.Fatal("test execution blocked by source scan")
	}
	if e := d.StopRun(waiting.ID); e != nil {
		t.Fatal(e)
	}
	if r := waitAPIRun(t, w, waiting.ID); r.Status != "canceled" {
		t.Fatal("stop blocked by source scan", r.Status)
	}
	if _, err := d.SaveProjectSources(w.Library().Projects[0], "", SourceRule{Mode: "off", Revision: rule.Revision}); err != nil {
		t.Fatal(err)
	}
	<-w.source.scanner
	w.source.wg.Wait()
	if len(w.source.indexes) != 0 || fileExists(filepath.Join(w.home, "runs", failed.ID, "source-diagnosis.json")) {
		t.Fatal("queued scan used revoked permission")
	}
}

func TestSourceBusinessCodeAndRoutePrivacy(t *testing.T) {
	w, d := apiDesktop(t)
	dir := t.TempDir()
	putSource(t, dir, "wrong.ts", "router.get('/api/orders-old', getOrders)")
	putSource(t, dir, "inventory.go", "func validate() {\n  fail(\"E_STOCK_MISSING\")\n}")
	setupSources(t, w, d, dir)
	body := `{"error":{"code":"E_STOCK_MISSING","message":"PRIVATE_BODY"}}`
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		rw.WriteHeader(http.StatusForbidden)
		fmt.Fprint(rw, body)
	}))
	defer server.Close()
	c, err := w.SaveCase(apiFixture(server.URL + "/api/orders?tracking=HIDDEN"))
	if err != nil {
		t.Fatal(err)
	}
	run := waitAPIRun(t, w, launchAPI(t, d, LaunchRequest{Browser: "api", Workers: 1, CaseIDs: []string{c.ID}}).ID)
	record := lastSource(t, sourceWait(t, w, d, run.ID).Cases[0])
	if len(record.Hits) != 1 || record.Hits[0].Path != "inventory.go" || !strings.Contains(record.Advice, "权限") || !strings.Contains(record.Hits[0].Reason, "业务错误码") {
		t.Fatal(record)
	}
	for _, file := range []string{"result.json", "summary.json", "source-diagnosis.json", "index.html"} {
		raw := readSourceArtifact(t, filepath.Join(w.home, "runs", run.ID), file)
		for _, forbidden := range []string{"PRIVATE_BODY", "E_STOCK_MISSING", "HIDDEN"} {
			if strings.Contains(raw, forbidden) {
				t.Fatal(file, forbidden)
			}
		}
	}
	if code := sourceBusinessCode([]byte(body), "E_STOCK_MISSING"); code != "" {
		t.Fatal("kept credential")
	}
	for _, input := range []string{`{"code":"alex@domain.com"}`, `{"error_code":"MY_SECRET"}`, `{"code":97987}`, `{"message":"E_USER_FAILURE"}`, `{"error":"this should be ignored"}`} {
		if v := sourceBusinessCode([]byte(input), ""); v != "" {
			t.Fatal(v)
		}
	}
	var q sourceQuery
	q.request("GET", "/api/orders/762ae1ed-6bc4-4914-8ca9-5dd621d41c52/42?access=12345", 401, 102)
	if strings.Contains(q.fact, "762ae") || strings.Contains(q.fact, "42") || strings.Contains(q.fact, "12345") {
		t.Fatal(q.fact)
	}
}

// Opt in to the physical large-tree check; the normal suite covers queue
// behaviour with a deterministic pause in TestSourceSchedulerIndependence.
func TestSourceLargeTree(t *testing.T) {
	if os.Getenv("WORKBENCH_SOURCE_LARGE") != "1" {
		t.Skip("set WORKBENCH_SOURCE_LARGE=1 for a real 10,000-file tree")
	}
	w, d := apiDesktop(t)
	dir := t.TempDir()
	text := strings.Repeat("export const alternate = '测试内容';\n", 120)
	for i := range 10000 {
		putSource(t, dir, fmt.Sprintf("pkg%d/service%d.ts", i/250, i), text)
	}
	putSource(t, dir, "order.ts", "function order(){ return '订单写入错误' }")
	rule := setupSources(t, w, d, dir)
	r := Run{ID: "large-batch", Status: "failed", Browser: "headless", Report: true, Source: "desktop"}
	for i := range 200 {
		r.Cases = append(r.Cases, CaseResult{ID: fmt.Sprintf("row-%d", i), BaseID: "data", Mode: "script", Status: "failed", ProjectID: "default", Error: "Expected: 订单写入错误"})
	}
	saveTestRun(t, w, r)
	received := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		close(received)
		select {
		case <-req.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer srv.Close()
	c, err := w.SaveCase(apiFixture(srv.URL + "/wait"))
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	if err := w.startSource(r, w.Library(), ""); err != nil {
		t.Fatal(err)
	}
	select {
	case <-time.After(3 * time.Second):
		t.Fatal("source task did not begin")
	default:
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		w.mu.Lock()
		started := w.source.active != nil
		w.mu.Unlock()
		if started {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("scan did not start")
		}
		time.Sleep(time.Millisecond)
	}
	call := launchAPI(t, d, LaunchRequest{Browser: "api", Workers: 1, CaseIDs: []string{c.ID}})
	select {
	case <-received:
	case <-time.After(4 * time.Second):
		t.Fatal("concurrent API stalled")
	}
	now, err := d.RunDetail(r.ID)
	if err != nil || !now.Report || len(now.Cases) != 200 || !now.Cases[0].SourceDetails.Running {
		t.Fatal("could not read the original report during the scan", err)
	}
	if err = d.StopRun(call.ID); err != nil {
		t.Fatal(err)
	}
	if waitAPIRun(t, w, call.ID).Status != "canceled" {
		t.Fatal("could not cancel concurrent API")
	}
	t.Log("concurrent run, report and cancellation", time.Since(start))
	w.source.wg.Wait()
	elapsed := time.Since(start)
	result, err := d.RunDetail(r.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range result.Cases {
		rec := lastSource(t, row)
		if len(rec.Hits) != 1 || rec.Hits[0].Path != "order.ts" {
			t.Fatal(row.ID, rec)
		}
	}
	idx := w.source.indexes[rule.Folders[0].Identity]
	if idx == nil || len(idx.files) != 10001 || idx.partial {
		t.Fatal("incomplete index")
	}
	t.Logf("cold scan %d files, %.1f MiB, %d failures %s", len(idx.files), float64(idx.size)/(1<<20), len(result.Cases), elapsed)
	start = time.Now()
	putSource(t, dir, "order.ts", "// changed\nfunction order(){ return '订单写入错误' }")
	if err := d.AnalyzeSource(r.ID, "row-0"); err != nil {
		t.Fatal(err)
	}
	recheck := sourceWait(t, w, d, r.ID)
	if lastSource(t, recheck.Cases[0]).Hits[0].Line != 2 || len(recheck.Cases[0].SourceDetails.Records) != 2 || len(recheck.Cases[1].SourceDetails.Records) != 1 {
		t.Fatal("stale hit after incremental update")
	}
	t.Log("incremental recheck", time.Since(start))
}

func TestSourceRedactionAndHTMLReferences(t *testing.T) {
	lines := []string{"const password =", "  'KEEP_THIS_PRIVATE'", "const mail = 'alex@example.test'", "const key = 'Bearer HIDDEN_TOKEN'", "const path = '/Users/fake/Project'", "post('/orders')"}
	output := strings.Join(cleanSourceLines(lines, 1, len(lines)), "\n")
	for _, forbidden := range []string{"KEEP_THIS_PRIVATE", "alex@", "HIDDEN_TOKEN", "/Users/fake"} {
		if strings.Contains(output, forbidden) {
			t.Fatal(output)
		}
	}
	if !strings.Contains(output, "post('/orders')") {
		t.Fatal("unrelated source was hidden", output)
	}
	d := SourceDiagnosis{ID: "row", At: 100, Summary: "找到 1 处关联", Hits: []SourceHit{{Alias: "后端", Path: "src/Order.java", Line: 12, Symbol: "hiddenSymbol", Checksum: "hiddenDigest"}}, Versions: []SourceVersion{{Alias: "后端", Commit: "hiddenCommit"}}, AI: &SourceConclusion{Model: "hiddenModel", At: 200, Cause: "需核对条件分支", References: []int{1}, Fix: "补充空值校验", Verify: "验证有效和无效数据"}}
	r := Run{ID: "row", Status: "failed", Cases: []CaseResult{{Name: "test", Status: "failed", Mode: "script", Error: "at /Users/DEV/workspace/Checkout.ts:12", Steps: []Step{{Text: "file:///opt/sample/src", Error: `C:\mywork\src\app.js`}}, SourceDetails: &SourceDetails{Records: []SourceDiagnosis{d}}}}}
	b, _, err := reportBytes(r, "html-source")
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"hiddenSymbol", "hiddenDigest", "hiddenCommit", "hiddenModel", "mywork", "/Users/DEV", "/opt/sample"} {
		if bytes.Contains(b, []byte(s)) {
			t.Fatal("unexpected export", s)
		}
	}
	if !bytes.Contains(b, []byte("[1] 后端 · src/Order.java:12")) || !bytes.Contains(b, []byte("补充空值校验")) || !strings.Contains(r.Cases[0].Steps[0].Text, "/opt/sample") {
		t.Fatal("wrong citation or original data modified", string(b))
	}
	r.Cases[0].SourceDetails.Records[0].Hits[0].Path = "../local/Bad.java"
	if sharedDiagnosis(r.Cases[0], true) != nil {
		t.Fatal("non-local path exported")
	}
}

func TestSourceDamagedHistoryPreservesReport(t *testing.T) {
	w, d := apiDesktop(t)
	setupSources(t, w, d, t.TempDir())
	r := Run{ID: "damaged", Source: "desktop", Status: "failed", Report: true, Cases: []CaseResult{{ID: "sample", Status: "failed", Error: "original error", ProjectID: "default"}}}
	dir := saveTestRun(t, w, r)
	for _, damaged := range []string{`{`, `{"runID":"damaged","cases":{"sample":[{}]}}`, `{"runID":"damaged","cases":{"sample":[{"id":"entry","versions":[],"hits":[],"ai":{"references":[4]}}]}}`} {
		putSource(t, dir, "source-diagnosis.json", damaged)
		if err := makeReport(dir, r); err != nil {
			t.Fatal(err)
		}
		got, err := d.RunDetail(r.ID)
		if err != nil || got.Cases[0].SourceDetails == nil || got.Cases[0].SourceDetails.Message == "" || !strings.Contains(readSourceArtifact(t, dir, "index.html"), "original error") || readSourceArtifact(t, dir, "source-diagnosis.json") != damaged {
			t.Fatal(err, got)
		}
	}
}
