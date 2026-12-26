package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func flowFixture(t *testing.T, w *Workbench, id, url string, calls ...ObservedCall) (TestCase, APIFlowRef) {
	t.Helper()
	row, err := w.SaveCase(TestCase{Name: id, URL: url, Mode: "script", ProjectID: "default", Script: "await page.title()"})
	if err != nil {
		t.Fatal(err)
	}
	ref := APIFlowRef{row.ID, row.ID, "browser-" + id}
	result := CaseResult{ID: row.ID, Name: row.Name, Mode: row.Mode, Status: "passed", ProjectID: row.ProjectID, Origin: loginSite(url), SourceOrigin: loginSite(url), Capture: &APIFlowCapture{Version: w.Library().flowVersion(row, "headless"), Count: len(calls), Calls: calls}}
	saveTestRun(t, w, Run{ID: ref.RunID, Browser: "headless", Started: 1, Status: "passed", Cases: []CaseResult{result}})
	w.invalidateSummaries()
	return row, ref
}

func TestAPIFlowPreviewRunAndRetry(t *testing.T) {
	w, d := apiDesktop(t)
	var seen []string
	var mu sync.Mutex
	var correct atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		seen = append(seen, r.Method+" "+r.URL.RequestURI())
		if r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected browser credentials")
		}
		if r.Method == "POST" {
			b, _ := io.ReadAll(r.Body)
			if string(b) != `{"page":7}` {
				t.Error("missing body")
			}
			out.WriteHeader(201)
		}
		if correct.Load() {
			fmt.Fprint(out, `{"code":0}`)
		} else {
			fmt.Fprint(out, `{"code":7}`)
		}
	}))
	defer srv.Close()
	const original = "https://web.example.invalid"
	row, ref := flowFixture(t, w, "checkout", original, ObservedCall{Path: "/first", Method: "GET", Status: 200}, ObservedCall{Path: "/orders/{param1}", Method: "POST", Status: 201, Query: []string{"sort"}, Body: true}, ObservedCall{Path: "/first", Method: "GET", Status: 500})
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "mock", Mappings: []SiteMapping{{From: original, To: srv.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	request := LaunchRequest{Flows: []APIFlowRef{ref}, Workers: 4, EnvironmentID: env.ID}
	preview, err := d.PreviewRun(request)
	if err != nil || preview.Workers != 1 || len(preview.Cases) != 3 || !preview.Cases[1].Write || preview.Cases[1].Issue == "" || preview.Cases[0].ID == preview.Cases[2].ID {
		t.Fatalf("bad preview %+v %v", preview, err)
	}
	request.PreviewKey = preview.PreviewKey
	if _, err = d.StartRun(request); err == nil {
		t.Fatal("launched with missing input")
	}
	flow, err := d.APIFlow(ref)
	if err != nil || flow.Steps[2].Request.Assertions[0].Value != "2xx" {
		t.Fatal(flow, err)
	}
	write := &flow.Steps[1].Request
	write.Params[0].Value = "test-record"
	write.Params[1].Value = "desc"
	write.Body = `{"page":7}`
	write.Assertions = append(write.Assertions, APIAssertion{Kind: "equals", Path: "code", Value: "0"})
	saved, err := d.SaveAPIFlow(flow)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = d.SaveAPIFlow(flow); err == nil {
		t.Error("stale concurrent update accepted")
	}
	if _, err = d.StartRun(request); err == nil {
		t.Error("stale preview accepted")
	}
	if len(seen) != 0 {
		t.Fatal("preview or save sent an HTTP request")
	}
	preview, err = d.PreviewRun(request)
	if err != nil || preview.Cases[1].URL != srv.URL+"/orders/test-record?sort=desc" || preview.Cases[1].Flow.Position != 2 {
		t.Fatal(preview, err)
	}
	request.PreviewKey = preview.PreviewKey
	run, err := d.StartRun(request)
	if err != nil {
		t.Fatal(err)
	}
	result := waitAPIRun(t, w, run.ID)
	if result.Status != "failed" || result.Cases[1].FailureKind != "接口断言" || result.Cases[2].Status != "skipped" || result.Cases[2].Started != 0 || result.Cases[1].API.Status != 201 {
		t.Fatalf("wrong results %+v", result)
	}
	data, _ := json.Marshal(result)
	if bytes.Contains(data, []byte("test-record")) || bytes.Contains(data, []byte("desc")) || bytes.Contains(data, []byte("page")) {
		t.Fatal("inputs in history")
	}
	correct.Store(true)
	retry := launchAPI(t, d, LaunchRequest{RetryID: run.ID})
	done := waitAPIRun(t, w, retry.ID)
	if done.Status != "passed" || len(done.Cases) != 1 || done.Cases[0].Flow.Position != 2 || done.ParentID != run.ID {
		t.Fatal(done)
	}
	mu.Lock()
	if !slices.Equal(seen, []string{"GET /first", "POST /orders/test-record?sort=desc", "POST /orders/test-record?sort=desc"}) {
		t.Error(seen)
	}
	mu.Unlock()
	recent, err := d.RecentResults()
	if err != nil || recent.LatestFlowID != retry.ID || recent.LatestAPIID != "" || len(recent.Flows) != 1 || recent.Flows[0].Ref != ref || recent.Cases[0].Case.Capture.Calls != nil {
		t.Fatal(recent, err)
	}
	if len(w.Library().Cases) != 6 {
		t.Fatal("observation created extra independent cases")
	}
	prior, err := d.RunDetail(ref.RunID)
	if err != nil || len(prior.Cases[0].Capture.Calls) != 3 {
		t.Fatal(prior, err)
	}
	prior.ID = "browser-next"
	prior.Started = 2
	prior.Cases[0].Capture.Calls[0].Elapsed = 904
	saveTestRun(t, w, prior)
	nextRef := ref
	nextRef.RunID = prior.ID
	next, err := d.APIFlow(nextRef)
	if err != nil || next.Steps[1].Request.Body != saved.Steps[1].Request.Body {
		t.Fatal("configuration lost", err)
	}
	prior.ID = "browser-changed"
	prior.Cases[0].Capture.Calls[0].Path = "/new-path"
	saveTestRun(t, w, prior)
	nextRef.RunID = prior.ID
	next, err = d.APIFlow(nextRef)
	if err != nil || next.Steps[1].Request.Body != "" {
		t.Fatal("unexpected edit on a different route")
	}
	row.Script = "await page.title();await page.title()"
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	if _, err = d.PreviewRun(request); err == nil {
		t.Fatal("stale source accepted")
	}
	if _, err = d.APIFlow(APIFlowRef{row.ID, "other", ref.RunID}); err == nil {
		t.Fatal("unexpected source accepted")
	}
	if _, err = w.launchWith(launchOptions{Source: "mcp", FlowRefs: []APIFlowRef{ref}, Workers: 1}, nil); err == nil {
		t.Fatal("agent flow launch")
	}
	if err = d.DeleteCase(row.ID); err != nil {
		t.Fatal(err)
	}
	if recent, err = d.RecentResults(); err != nil || len(recent.Flows) != 0 {
		t.Fatal(recent, err)
	}
}

func TestAPIFlowParallelAndCancel(t *testing.T) {
	w, d := apiDesktop(t)
	var active, highest, after atomic.Int32
	started := make(chan struct{}, 4)
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/after" {
			after.Add(1)
			return
		}
		n := active.Add(1)
		defer active.Add(-1)
		for old := highest.Load(); old < n && !highest.CompareAndSwap(old, n); old = highest.Load() {
		}
		started <- struct{}{}
		select {
		case <-r.Context().Done():
		case <-time.After(time.Second * 5):
		}
	}))
	defer srv.Close()
	var refs []APIFlowRef
	for _, id := range []string{"a", "b", "c"} {
		_, ref := flowFixture(t, w, id, srv.URL, ObservedCall{Method: "GET", Path: "/slow"}, ObservedCall{Method: "GET", Path: "/after"})
		refs = append(refs, ref)
	}
	w.setLimit(2)
	run := launchAPI(t, d, LaunchRequest{Flows: refs, Workers: 3})
	for range 2 {
		select {
		case <-started:
		case <-time.After(2 * time.Second):
			t.Fatal("independent flows not scheduled concurrently")
		}
	}
	if err := d.StopRun(run.ID); err != nil {
		t.Fatal(err)
	}
	result := waitAPIRun(t, w, run.ID)
	if result.Status != "canceled" || highest.Load() != 2 || after.Load() != 0 || w.board().Used != 0 {
		t.Fatal(result, highest.Load(), after.Load())
	}
}

func TestAPIFlowBrowserIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("requires local Chromium")
	}
	w := newTestApp(t)
	w.state.Video = "off"
	var sent atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			out.Header().Set("Content-Type", "text/html")
			fmt.Fprint(out, `<button id="load" onclick="load()">Load</button><script>async function load(){
   await fetch('/api/orders/2998?page=private-query');
   await fetch('/api/update',{method:'POST',body:'private-body'});
   await fetch('/api/orders/2998?page=later');
   await fetch('/login');await fetch('/file.svg');await fetch('/api/skip?token=not-saved');document.title='done'
  }</script>`)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			sent.Add(1)
		}
		out.Header().Set("Content-Type", "application/json")
		if r.Method == "POST" {
			out.WriteHeader(201)
		}
		fmt.Fprint(out, `{"note":"response-data"}`)
	}))
	defer srv.Close()
	c, err := w.SaveCase(TestCase{Mode: "script", Name: "流程", URL: srv.URL + "/", Data: `[{"v":1},{"v":2}]`, Script: `await test.step('load',async()=>{await page.click('#load');await expect(page).toHaveTitle('done')})`, EgoScript: `await page.snapshot();await page.click('#load');await page.waitForFunction(()=>document.title==='done')`})
	if err != nil {
		t.Fatal(err)
	}
	browser, workers := "headless", 2
	if os.Getenv("WORKBENCH_EGO_INTEGRATION") == "1" {
		browser, workers = "ego", 1
	}
	task, err := w.launch([]string{c.ID}, browser, false, workers, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, task.done)
	r := task.run
	if r.Status != "passed" || len(r.Cases) != 2 || sent.Load() != 8 {
		t.Fatal(r, sent.Load())
	}
	for i, result := range r.Cases {
		capture := result.Capture
		if capture == nil || capture.Count != 3 || capture.Truncated || len(capture.Calls) != 3 {
			t.Fatalf("%d capture %+v, case %+v", i, capture, result)
		}
		first, second := capture.Calls[0], capture.Calls[1]
		if first.Path != "/api/orders/{param1}" || first.Step == 0 || first.Step != second.Step || second.Status != 201 || !second.Body || capture.Calls[2].Path != first.Path || !slices.Equal(first.Query, []string{"page"}) {
			t.Fatal(result.Steps, capture)
		}
		data, _ := json.Marshal(capture)
		for _, raw := range []string{"private-body", "private-query", "response-data", "not-saved", "2998", "/login"} {
			if bytes.Contains(data, []byte(raw)) {
				t.Fatalf("unexpected value in observation %s", raw)
			}
		}
		if fileExists(filepath.Join(task.dir, fmt.Sprintf("flow-%d.json", i))) {
			t.Error("temporary file remained")
		}
	}
	recent, err := w.recentResults()
	if err != nil || len(recent.Flows) != 2 || recent.Flows[0].Ref.RowID == recent.Flows[1].Ref.RowID || recent.Flows[0].Ref.CaseID != c.ID {
		t.Fatal(recent, err)
	}
}

func TestAPIFlowSitesAndYAML(t *testing.T) {
	if os.Getenv("WORKBENCH_INTEGRATION") != "1" {
		t.Skip("requires local Chromium")
	}
	w := newTestApp(t)
	w.state.Video = "off"
	d := &Desktop{client: &localClient{direct: w}}
	var calls atomic.Int32
	backend := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/stock" {
			http.NotFound(out, r)
			return
		}
		out.Header().Set("Access-Control-Allow-Origin", "*")
		calls.Add(1)
		fmt.Fprint(out, "ok")
	}))
	defer backend.Close()
	page := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		out.Header().Set("Content-Type", "text/html")
		fmt.Fprintf(out, "<script>window.ready=fetch('%s/api/stock').then(()=>document.title='done')</script>", backend.URL)
	}))
	defer page.Close()
	row, err := d.SaveCase(TestCase{Mode: "yaml", Name: "查询库存", ProjectID: "default", URL: page.URL, YAML: "tasks:\n  - name: 库存\n    flow:\n      - javascript: window.ready\n      - sleep: 300"})
	if err != nil {
		t.Fatal(err)
	}
	run := func() Run {
		task, err := w.launch([]string{row.ID}, "headless", false, 1, "", nil)
		if err != nil {
			t.Fatal(err)
		}
		waitTask(t, task.done)
		if task.run.Status != "passed" || task.run.Cases[0].Capture == nil {
			t.Fatal(task.run)
		}
		return task.run
	}
	r := run()
	if r.Cases[0].Capture.Count != 0 || calls.Load() != 1 {
		t.Fatal(r.Cases[0].Capture, calls.Load())
	}
	scope := APIFlowSites{CaseID: row.ID, ProjectID: row.ProjectID, Origin: page.URL, Sites: []string{page.URL, backend.URL + "/", backend.URL}}
	if err = d.SaveAPIFlowSites(scope); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(w.Library().additionalSites(row.ID), []string{backend.URL}) {
		t.Fatal(w.Library().FlowSites)
	}
	r = run()
	ref := APIFlowRef{row.ID, row.ID, r.ID}
	flow, err := d.APIFlow(ref)
	if err != nil || len(flow.Steps) != 1 || flow.Steps[0].Call.Origin != backend.URL {
		t.Fatal(flow, err)
	}
	req := LaunchRequest{Flows: []APIFlowRef{ref}, Workers: 1}
	p, err := d.PreviewRun(req)
	if err != nil || p.Cases[0].URL != backend.URL+"/api/stock" || calls.Load() != 2 {
		t.Fatal(p, err, calls.Load())
	}
	result := waitAPIRun(t, w, launchAPI(t, d, req).ID)
	if result.Status != "passed" || calls.Load() != 3 {
		t.Fatal(result, calls.Load())
	}
	debug := APIDebugInput{ID: "flow-debug", Flow: &APIFlowLink{Ref: ref, Position: 1}, Case: TestCase{Mode: "api", Name: row.Name, ProjectID: row.ProjectID, URL: backend.URL + "/api/stock", API: &flow.Steps[0].Request}}
	target, err := d.PreviewAPIRequest(debug)
	if err != nil || target.URL != backend.URL+"/api/stock" {
		t.Fatal(target, err)
	}
	debug.PreviewKey = target.PreviewKey
	changed := debug
	changed.Case.URL = page.URL + "/api/stock"
	if _, err = d.PreviewAPIRequest(changed); err == nil {
		t.Error("debug target modified")
	}
	response, err := d.SendAPIRequest(debug)
	if err != nil || response.Body != "ok" || calls.Load() != 4 {
		t.Fatal(response, err, calls.Load())
	}
	scope.Sites = nil
	if err = d.SaveAPIFlowSites(scope); err != nil {
		t.Fatal(err)
	}
	if _, err = d.SendAPIRequest(debug); err == nil || calls.Load() != 4 {
		t.Error("debug sent after site removal")
	}
	if _, err = d.SaveAPIFlow(flow); err == nil {
		t.Error("edited stale flow")
	}
	req.PreviewKey = p.PreviewKey
	if _, err = d.StartRun(req); err == nil {
		t.Error("ran after origin removal")
	}
	if _, err = d.PreviewRun(req); err == nil {
		t.Error("previewed after origin removal")
	}
}

func TestAPIFlowSuiteFollowsCurrentSource(t *testing.T) {
	w, d := apiDesktop(t)
	var sent atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/current" {
			t.Errorf("unexpected route %s", r.URL.Path)
		}
		if sent.Add(1) == 1 {
			out.WriteHeader(409)
		}
	}))
	defer srv.Close()
	row, ref := flowFixture(t, w, "suite", srv.URL, ObservedCall{Method: "GET", Path: "/previous"})
	suite, err := d.SaveSuite(Suite{Name: "调用回归", CaseIDs: []string{row.ID}, Flow: true, Browser: "headless", Workers: 2})
	if err != nil || suite.Browser != "api" || !suite.Flow {
		t.Fatal(suite, err)
	}
	input := LaunchRequest{SuiteID: suite.ID}
	previous, err := d.APIFlow(ref)
	if err != nil {
		t.Fatal(err)
	}
	p, err := d.PreviewRun(input)
	if err != nil || len(p.Cases) != 1 || p.Cases[0].Flow.Ref != ref || p.Cases[0].URL != srv.URL+"/previous" {
		t.Fatal(p, err)
	}
	if _, err = d.StartRun(input); err == nil {
		t.Error("unconfirmed suite executed")
	}
	if err = d.SetTimedSuite(TimedSuite{SuiteID: suite.ID, Frequency: "daily", At: "09:00", PreviewKey: p.PreviewKey}, true); err == nil {
		t.Error("unattended flow execution")
	}
	if _, err = w.launchWith(launchOptions{SuiteID: suite.ID, Source: "mcp", PreviewKey: p.PreviewKey}, nil); err == nil {
		t.Error("agent executed suite")
	}
	r, err := w.findRun(ref.RunID)
	if err != nil {
		t.Fatal(err)
	}
	r.ID = "new-source"
	r.Started++
	r.Cases[0].Capture.Calls[0].Path = "/current"
	saveTestRun(t, w, r)
	w.invalidateSummaries()
	input.PreviewKey = p.PreviewKey
	if _, err = d.PreviewRun(LaunchRequest{Flows: []APIFlowRef{ref}, Workers: 1}); err == nil {
		t.Error("superseded source allowed")
	}
	if _, err = d.SaveAPIFlow(previous); err == nil {
		t.Error("modified superseded flow")
	}
	if _, err = d.StartRun(input); err == nil || sent.Load() != 0 {
		t.Fatal("stale preview executed")
	}
	input.PreviewKey = ""
	run := waitAPIRun(t, w, launchAPI(t, d, input).ID)
	if run.Status != "failed" || run.SuiteID != suite.ID || run.Cases[0].Flow.Ref.RunID != r.ID {
		t.Fatal(run)
	}
	retry := waitAPIRun(t, w, launchAPI(t, d, LaunchRequest{RetryID: run.ID}).ID)
	if retry.Status != "passed" || retry.SuiteID != suite.ID || sent.Load() != 2 {
		t.Fatal(retry)
	}
	recent, err := d.RecentResults()
	if err != nil || len(recent.Suites) != 1 || recent.Suites[0].ID != run.ID || recent.Flows[0].ResultID != retry.ID {
		t.Fatal(recent, err)
	}
	row.Script = "await page.title();await page.title()"
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	if _, err = d.PreviewRun(input); err == nil {
		t.Fatal("stale suite can run")
	}
	api, err := d.SaveCase(TestCase{Mode: "api", Name: "independent", URL: srv.URL, API: &APIRequest{Method: "GET", TimeoutMS: 1000}})
	if err != nil {
		t.Fatal(err)
	}
	suite.CaseIDs = []string{api.ID}
	if _, err = d.SaveSuite(suite); err == nil {
		t.Fatal("independent API added as flow source")
	}
}

func TestAPIFlowRowsAndSites(t *testing.T) {
	w, d := apiDesktop(t)
	row, ref := flowFixture(t, w, "data", "https://app.example.invalid", ObservedCall{Method: "GET", Path: "/orders", Query: []string{"id", "id"}})
	flow, err := d.APIFlow(ref)
	if err != nil {
		t.Fatal(err)
	}
	flow.Steps[0].Request.Params = flow.Steps[0].Request.Params[:1]
	if _, err = d.SaveAPIFlow(flow); err == nil {
		t.Fatal("lost repeated parameter")
	}
	scope := APIFlowSites{CaseID: row.ID, Origin: row.URL, ProjectID: row.ProjectID}
	for _, site := range []string{"https://*.example.invalid", "https://a.example.invalid/path", "https://a.example.invalid?key=bad", "file:///tmp", "http://user@host"} {
		scope.Sites = []string{site}
		if d.SaveAPIFlowSites(scope) == nil {
			t.Errorf("accepted site %s", site)
		}
	}
	scope.Sites = []string{"https://api.example.invalid"}
	if err = d.SaveAPIFlowSites(scope); err != nil {
		t.Fatal(err)
	}
	if len(w.Library().browserInputs([]TestCase{row}, false)[0].Sites) != 0 {
		t.Fatal("shared sites with unauthorized traffic")
	}
	row.Data = `[{"a":1},{"a":2},{"a":1}]`
	row.URL = "https://new.example.invalid"
	row, err = d.SaveCase(row)
	if err != nil || len(w.Library().FlowSites) != 0 {
		t.Fatal(err, w.Library().FlowSites)
	}
	s := w.Library()
	rows, err := s.expandRows([]TestCase{row}, launchOptions{Browser: "headless"})
	if err != nil {
		t.Fatal(err)
	}
	all, err := w.findRun(ref.RunID)
	if err != nil {
		t.Fatal(err)
	}
	latest := Run{Status: "passed", Browser: "headless", ID: "current"}
	for _, exec := range rows {
		latest.Cases = append(latest.Cases, CaseResult{ID: exec.ID, BaseID: row.ID, Status: "passed", Origin: row.URL, Capture: &APIFlowCapture{Version: s.flowVersion(row, "headless"), Count: 1}})
	}
	retry := Run{ID: "retry", Browser: "headless", Status: "failed", Cases: []CaseResult{latest.Cases[1]}}
	retry.Cases[0].Capture = &APIFlowCapture{Version: s.flowVersion(row, "headless"), Unavailable: true}
	sources := s.flowSources([]Run{retry, latest, all})
	if len(sources) != 3 || sources[0].Ref.RunID != "current" || sources[1].Ref.RunID != "retry" || !sources[1].Unavailable || sources[2].Ref.RowID != rows[2].ID || sources[2].Ref.RowID == sources[0].Ref.RowID {
		t.Fatal(sources)
	}
	row.Data = `[{"a":2},{"a":3}]`
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	sources = w.Library().flowSources([]Run{latest, all})
	if len(sources) != 2 || !sources[0].Changed || sources[1].Ref.RunID != "" {
		t.Fatal(sources)
	}
}

func TestAPIFlowBackupAndCleanup(t *testing.T) {
	w, d := apiDesktop(t)
	row, ref := flowFixture(t, w, "private-flow", "https://store.example.invalid", ObservedCall{Method: "POST", Path: "/order", Body: true, Status: 201})
	flow, err := d.APIFlow(ref)
	if err != nil {
		t.Fatal(err)
	}
	flow.Steps[0].Request.Body = `{"order":"entered-value"}`
	if _, err = d.SaveAPIFlow(flow); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(w.home, "api-flows", digest(row.ID))
	configs, err := os.ReadDir(dir)
	if err != nil || len(configs) != 1 {
		t.Fatal(configs, err)
	}
	if info, err := configs[0].Info(); err != nil || info.Mode().Perm()&0077 != 0 {
		t.Fatal("unexpected permissions on flow configuration", err)
	}
	scope := APIFlowSites{CaseID: row.ID, ProjectID: row.ProjectID, Origin: row.URL, Sites: []string{"https://warehouse.example.invalid"}}
	if err = d.SaveAPIFlowSites(scope); err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Flow: true, Workers: 1, Name: "订单动线", CaseIDs: []string{row.ID}})
	if err != nil {
		t.Fatal(err)
	}
	backup, err := json.Marshal(w.Library().assetBackup())
	if err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{"entered-value", "warehouse.example.invalid", ref.RunID, "flowSites"} {
		if bytes.Contains(backup, []byte(forbidden)) {
			t.Error("backup contained private flow state", forbidden)
		}
	}
	p, err := d.PreviewBackup(string(backup))
	if err != nil || p.Missing != 0 {
		t.Fatal(p, err)
	}
	if _, err = d.RestoreAssets(string(backup), p.PreviewKey, false); err != nil {
		t.Fatal(err)
	}
	state := w.Library()
	if len(state.Suites) != 2 {
		t.Fatal(state.Suites)
	}
	copy := state.Suites[1]
	if copy.ID == suite.ID || !copy.Flow || copy.Browser != "api" || len(copy.CaseIDs) != 1 || copy.CaseIDs[0] == row.ID || len(state.additionalSites(copy.CaseIDs[0])) > 0 {
		t.Fatal(copy)
	}
	if _, err = d.PreviewRun(LaunchRequest{SuiteID: copy.ID}); err == nil || !strings.Contains(err.Error(), "生成") {
		t.Fatal("restored suite reused original observation", err)
	}
	if err = d.DeleteCase(row.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(dir); !os.IsNotExist(err) || len(w.Library().FlowSites) != 0 {
		t.Fatal("flow configuration remained after deleting source", err)
	}
	if old, err := d.RunDetail(ref.RunID); err != nil || old.Cases[0].Capture.Count != 1 {
		t.Fatal("lost historical evidence", err)
	}
}
