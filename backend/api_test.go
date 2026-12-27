package main

import (
	"context"
	"encoding/json"
	"errors"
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

func apiFixture(raw string) TestCase {
	return TestCase{Name: "订单查询", URL: raw, ProjectID: "default", Mode: "api", API: &APIRequest{Method: "GET", Params: []APIParam{}, Assertions: []APIAssertion{}, Auth: "none"}}
}
func apiDesktop(t *testing.T) (*Workbench, *Desktop) {
	t.Helper()
	w := newTestApp(t)
	w.root = t.TempDir() // no Playwright project, browser or SDK
	t.Setenv("MIDSCENE_MODEL_API_KEY", "")
	return w, &Desktop{client: &localClient{direct: w}}
}
func waitAPIRun(t *testing.T, w *Workbench, id string) Run {
	t.Helper()
	w.runMu.Lock()
	var done chan struct{}
	for _, task := range w.tasks {
		if task.run.ID == id {
			done = task.done
		}
	}
	w.runMu.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-time.After(6 * time.Second):
			t.Fatal("batch did not finish")
		}
	}
	result, err := w.findRun(id)
	if err != nil || !complete(result) {
		t.Fatal(result, err)
	}
	return result
}
func launchAPI(t *testing.T, d *Desktop, in LaunchRequest) Run {
	t.Helper()
	p, err := d.PreviewRun(in)
	if err != nil || p.Browser != "api" || p.Model != "" {
		t.Fatal(p, err)
	}
	in.PreviewKey = p.PreviewKey
	r, err := d.StartRun(in)
	if err != nil {
		t.Fatal(err, p)
	}
	return r
}
func TestAPISeparateRecentRuns(t *testing.T) {
	w, d := apiDesktop(t)
	saveTestRun(t, w, Run{ID: "api-old", Browser: "api", Started: 1, Status: "passed"})
	saveTestRun(t, w, Run{ID: "api-new", Browser: "api", Started: 2, Status: "failed"})
	// The newest API run can be older than a whole page of browser runs.
	for i := 0; i < 35; i++ {
		saveTestRun(t, w, Run{ID: fmt.Sprintf("web-%d", i), Browser: "headed", Started: int64(i + 3), Status: "passed"})
	}
	recent, err := d.RecentResults()
	if err != nil || recent.LatestAPIID != "api-new" || recent.LatestWebID != "web-34" || recent.LatestID != "web-34" {
		t.Fatal(recent, err)
	}
}

func TestAPIDebug(t *testing.T) {
	w, d := apiDesktop(t)
	const secret = "private-test-value"
	var sent atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		sent.Add(1)
		body, _ := io.ReadAll(r.Body)
		if r.Method != "POST" || r.URL.EscapedPath() != "/item/a%2Fb%20c" || strings.Join(r.URL.Query()["q"], ",") != "原值,a+b,2" || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Test") != "ordinary" || string(body) != `{"payload":true}` {
			t.Errorf("incorrect request %s %s %s", r.Method, r.URL, body)
		}
		out.Header().Set("Set-Cookie", "sensitive-cookie")
		out.Header().Set("X-Example", "ok")
		if r.Header.Get("Authorization") != "Bearer "+secret && r.Header.Get("X-Custom-Key") != secret {
			t.Error("missing credential")
		}
		fmt.Fprint(out, `{"code":0,"data":{"list":[{"id":1234567890123456789}],"optional":null},"echo":"`+secret+`"}`)
	}))
	defer server.Close()
	row := apiFixture(server.URL + "/item/{id}?q=原值")
	row.API.Method = "POST"
	row.API.Body = `{"payload":true}`
	row.API.Params = []APIParam{{In: "path", Name: "id", Value: "a/b c"}, {In: "header", Name: "X-Test", Value: "ordinary"}, {In: "query", Name: "q", Value: "a+b"}, {In: "query", Name: "q", Value: "2"}, {In: "query", Name: "q", Value: "no", Disabled: true}}
	row.API.Assertions = []APIAssertion{{Kind: "status", Value: "200,201"}, {Kind: "time", Value: "5000"}, {Kind: "exists", Path: "data.optional"}, {Kind: "equals", Path: "data.list[0].id", Value: "1234567890123456789"}, {Kind: "equals", Path: "$.code", Value: "0"}, {Kind: "equals", Disabled: true}}
	for _, auth := range []string{"bearer", "apiKey"} {
		row.API.Auth = auth
		row.API.AuthHeader = "X-Custom-Key"
		ref := APISecretRef{Origin: server.URL, ProjectID: row.ProjectID, Auth: auth, AuthHeader: row.API.AuthHeader}
		if ok, err := d.ManageAPISecret(ref, "save", secret); err != nil || !ok {
			t.Fatal(err)
		}
		if ok, err := d.ManageAPISecret(ref, "status", ""); err != nil || !ok {
			t.Fatal(err)
		}
		in := APIDebugInput{ID: "test", Case: row}
		target, err := d.PreviewAPIRequest(in)
		if err != nil || !target.Write || !strings.Contains(target.URL, "a%2Fb%20c") {
			t.Fatal(target, err)
		}
		if _, err = d.SendAPIRequest(in); err == nil {
			t.Fatal("unconfirmed write")
		}
		in.PreviewKey = target.PreviewKey
		res, err := d.SendAPIRequest(in)
		if err != nil || res.Error != "" || len(res.Checks) != 5 || res.Stats.Status != 200 || !strings.Contains(res.Headers, "X-Example: ok") || strings.Contains(res.Headers, "sensitive-cookie") || strings.Contains(res.Body, secret) || !strings.Contains(res.Body, "code") {
			t.Fatal(res, err)
		}
		row.API.Assertions[4].Value = `"0"`
		if _, err = d.SendAPIRequest(in); err == nil {
			t.Fatal("stale preview")
		}
		res = w.requestAPI(t.Context(), row, true)
		if res.FailureKind != "接口断言" || res.Checks[4].Passed {
			t.Fatal(res)
		}
		row.API.Assertions[4].Value = "0"
		if _, err = d.ManageAPISecret(ref, "delete", ""); err != nil {
			t.Fatal(err)
		}
		if res = w.requestAPI(t.Context(), row, true); res.FailureKind != "接口认证" {
			t.Fatal(res)
		}
	}
	if sent.Load() != 4 {
		t.Fatal(sent.Load())
	}
	if history, _ := d.History(); len(history) > 0 {
		t.Fatal("debug created history")
	}
}
func TestAPISuiteAndRetry(t *testing.T) {
	w, d := apiDesktop(t)
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer target-secret" {
			t.Error("wrong key at mapped site")
		}
		fmt.Fprint(out, `{"code":77,"private":"response-must-stay-private"}`)
	}))
	defer server.Close()
	const origin = "https://original.invalid"
	row := apiFixture(origin + "/users/{id}?filter=private-query")
	row.API.Auth = "bearer"
	row.API.Method = "PUT"
	row.API.Body = `{"message":"request-must-stay-private"}`
	row.API.Params = []APIParam{{In: "path", Name: "id", Value: "private-user"}}
	row.API.Assertions = []APIAssertion{{Kind: "equals", Path: "code", Value: "0"}}
	row, err := d.SaveCase(row)
	if err != nil {
		t.Fatal(err)
	}
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "本机", Mappings: []SiteMapping{{origin, server.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "接口回归", EnvironmentID: env.ID, CaseIDs: []string{row.ID}, Browser: "ego", Workers: 2})
	if err != nil || suite.Browser != "api" {
		t.Fatal(err, suite)
	}
	ref := APISecretRef{Origin: origin, ProjectID: "default", Auth: "bearer"}
	if _, err = d.ManageAPISecret(ref, "save", "original-secret"); err != nil {
		t.Fatal(err)
	}
	if _, err = d.Start([]string{row.ID}, "headed", false, 1); err == nil {
		t.Fatal("legacy launch bypassed API preview")
	}
	launch := LaunchRequest{SuiteID: suite.ID}
	p, err := d.PreviewRun(launch)
	if err != nil || !p.Cases[0].Write || p.Cases[0].URL != server.URL+"/users/private-user?filter=private-query" {
		t.Fatal(err, p)
	}
	fail := waitAPIRun(t, w, launchAPI(t, d, launch).ID)
	if fail.Cases[0].FailureKind != "接口认证" || calls.Load() != 0 {
		t.Fatal(fail)
	}
	ref.Origin = server.URL
	if _, err = d.ManageAPISecret(ref, "save", "target-secret"); err != nil {
		t.Fatal(err)
	}
	ref.ProjectID = ""
	if ok, _ := d.ManageAPISecret(ref, "status", ""); ok {
		t.Fatal("project isolation")
	}
	run := waitAPIRun(t, w, launchAPI(t, d, launch).ID)
	if _, err = d.RetryFailed(run.ID); err == nil {
		t.Fatal("legacy retry bypassed confirmation")
	}
	result := run.Cases[0]
	if run.Status != "failed" || result.FailureKind != "接口断言" || result.API.Status != 200 || result.FailedStep != 3 || !run.Report || run.Replay || result.Video != "" || result.Screenshot || result.UsesAI || result.API.Bytes == 0 {
		t.Fatal(run)
	}
	dir := filepath.Join(w.home, "runs", run.ID)
	files, _ := os.ReadDir(dir)
	for _, f := range files {
		b, _ := os.ReadFile(filepath.Join(dir, f.Name()))
		for _, private := range []string{"private-user", "private-query", "original-secret", "target-secret", "response-must-stay-private", "request-must-stay-private"} {
			if strings.Contains(string(b), private) {
				t.Fatal("report leak", private)
			}
		}
		if f.Name() == "index.html" && (!strings.Contains(string(b), "接口测试") || !strings.Contains(string(b), "HTTP 200")) {
			t.Fatal("missing HTTP report")
		}
		if f.Name() == "input.json" {
			t.Fatal("unexpected browser input")
		}
	}
	env.Mappings[0].To = "https://changed.invalid"
	if _, err = d.SaveEnvironment(env); err != nil {
		t.Fatal(err)
	}
	row.API.Assertions[0].Value = "77"
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	retry := waitAPIRun(t, w, launchAPI(t, d, LaunchRequest{RetryID: run.ID}).ID)
	if retry.ParentID != run.ID || retry.Status != "passed" || retry.Cases[0].Origin != server.URL || calls.Load() != 2 || w.board().Used != 0 {
		t.Fatal(retry, calls.Load())
	}
	f, err := d.Diagnose(retry.ID, run.ID)
	if err != nil || len(f) == 0 || f[0].Change != "恢复通过" {
		t.Fatal(err, f)
	}
	b, _ := os.ReadFile(w.path())
	if strings.Contains(string(b), "target-secret") {
		t.Fatal("workspace key leak")
	}
}
func TestAPISlotsStopAndCancellation(t *testing.T) {
	w, d := apiDesktop(t)
	w.setLimit(2)
	started := make(chan bool, 8)
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		started <- true
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer server.Close()
	var ids []string
	for range 4 {
		c, err := d.SaveCase(apiFixture(server.URL))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, c.ID)
	}
	wait := func() {
		t.Helper()
		select {
		case <-started:
		case <-time.After(3 * time.Second):
			t.Fatal("request did not start")
		}
	}
	run := launchAPI(t, d, LaunchRequest{Workers: 4, CaseIDs: ids})
	wait()
	wait()
	if b := w.board(); b.Used != 2 || len(b.Active) != 1 || b.Active[0].Cases[2].Status != "pending" {
		t.Fatal(b)
	}
	if err := d.StopRun(run.ID); err != nil {
		t.Fatal(err)
	}
	result := waitAPIRun(t, w, run.ID)
	for _, c := range result.Cases {
		if c.Status != "canceled" {
			t.Fatal(c)
		}
	}
	if w.board().Used != 0 || len(started) > 0 {
		t.Fatal("slot or network leak")
	}
	in := APIDebugInput{Case: apiFixture(server.URL), ID: "cancel"}
	target, err := d.PreviewAPIRequest(in)
	if err != nil {
		t.Fatal(err)
	}
	in.PreviewKey = target.PreviewKey
	done := make(chan APIResponse, 1)
	go func() { res, _ := d.SendAPIRequest(in); done <- res }()
	wait()
	if err := d.CancelAPIRequest(in.ID); err != nil {
		t.Fatal(err)
	}
	if v := <-done; v.FailureKind != "已停止" {
		t.Fatal(v)
	}
	row := apiFixture(server.URL)
	row.API.TimeoutMS = 50
	if out := w.requestAPI(context.Background(), row, false); out.FailureKind != "超时" {
		t.Fatal(out)
	}
}
func TestAPIAccess(t *testing.T) {
	w, d := apiDesktop(t)
	regular := w.Library().Cases[0]
	row, err := d.SaveCase(apiFixture("https://not-sent.invalid/path"))
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{row.ID, regular.ID}
	if _, err = d.SaveSuite(Suite{Name: "混合", CaseIDs: ids, Browser: "headed", Workers: 1}); err == nil {
		t.Fatal("mixed suite")
	}
	if _, err = d.PreviewRun(LaunchRequest{CaseIDs: ids, Browser: "headed", Workers: 1}); err == nil {
		t.Fatal("mixed batch")
	}
	if err = d.Configure(AgentSettings{Enabled: true, Workers: 1, Grants: []ProjectGrant{{ProjectID: "default", Run: true, Read: true, Draft: true}}}); err != nil {
		t.Fatal(err)
	}
	for _, in := range []agentInput{{Op: "get_case", CaseID: row.ID}, {Op: "run_tests", CaseIDs: []string{row.ID}}, {Op: "submit_draft", Drafts: []draftInput{{CaseID: row.ID, ProjectID: "default", BaseVersion: caseVersion(row), Name: "覆盖", Mode: "ai"}}}} {
		if _, err = w.agent("mcp", in); !errors.Is(err, errPermission) {
			t.Fatal(in.Op, err)
		}
	}
	for _, u := range []string{"https://name:password@example.com/", "file:///etc/hosts", "https://example.com/?token=redact", "https://example.com:99999/"} {
		if _, e := d.SaveCase(apiFixture(u)); e == nil {
			t.Fatal("invalid URL accepted")
		}
	}
	row.API.Params = []APIParam{{In: "header", Name: "Authorization", Value: "private"}}
	if _, err = d.SaveCase(row); err == nil {
		t.Fatal("unsafe header accepted")
	}
}

func TestAPITransportBoundaries(t *testing.T) {
	w, d := apiDesktop(t)
	var redirected, writes atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redirect":
			if r.Method != "POST" {
				t.Error("incorrect method")
			}
			writes.Add(1)
			http.Redirect(out, r, "/followed", http.StatusTemporaryRedirect)
		case "/followed":
			redirected.Add(1)
		case "/denied":
			out.WriteHeader(http.StatusForbidden)
		case "/unauthenticated":
			out.WriteHeader(http.StatusUnauthorized)
		case "/large":
			_, _ = io.WriteString(out, strings.Repeat("x", apiResponseLimit+1))
		case "/bigSpec":
			_, _ = io.WriteString(out, strings.Repeat("x", apiDocumentLimit+1))
		case "/binary":
			_, _ = out.Write([]byte{0xff, 0x00, 0x12})
		case "/missing":
			out.WriteHeader(http.StatusNotFound)
		default:
			if r.Method != strings.TrimPrefix(r.URL.Path, "/") {
				t.Error("unexpected method", r.Method)
			}
			out.WriteHeader(204)
		}
	}))
	defer server.Close()
	for _, method := range apiMethods {
		c := apiFixture(server.URL + "/" + method)
		c.API.Method = method
		out := w.requestAPI(t.Context(), c, true)
		if out.Stats.Status != 204 || out.Error != "" || len(out.Checks) != 1 || !out.Checks[0].Passed || out.Body != "" {
			t.Fatal(out)
		}
	}
	for path, kind := range map[string]string{"/redirect": "HTTP 状态", "/unauthenticated": "接口认证", "/denied": "接口认证", "/missing": "HTTP 状态", "/large": "响应过大", "/binary": ""} {
		c := apiFixture(server.URL + path)
		if path == "/redirect" {
			c.API.Method = "POST"
			c.API.Body = "{}"
		}
		out := w.requestAPI(t.Context(), c, true)
		if out.FailureKind != kind || path == "/large" && (len(out.Checks) > 0 || out.Body != "") || path == "/binary" && !strings.Contains(out.Body, "二进制") {
			t.Fatal(path, out.FailureKind)
		}
	}
	if _, err := d.PreviewAPIDocument(server.URL+"/bigSpec", ""); err == nil || !strings.Contains(err.Error(), "8 MB") {
		t.Fatal(err)
	}
	if writes.Load() != 1 || redirected.Load() != 0 {
		t.Fatal("redirect or retry followed")
	}
	row := apiFixture(server.URL)
	row.API.Method = "POST"
	row.API.Body = strings.Repeat(" ", apiBodyLimit+1)
	if _, err := d.SaveCase(row); err == nil {
		t.Fatal("accepted oversized body")
	}
	server.Close()
	failure := w.requestAPI(t.Context(), apiFixture(server.URL+"/a?contact=private-user"), true)
	if failure.FailureKind != "网络异常" || strings.Contains(failure.Error+failure.Stats.URL, "private-user") {
		t.Fatal(failure)
	}
}

func TestAPICrossBatchLimit(t *testing.T) {
	w, d := apiDesktop(t)
	w.setLimit(1)
	entered := make(chan string, 2)
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		entered <- r.URL.Path
		select {
		case <-release:
		case <-r.Context().Done():
		case <-time.After(4 * time.Second):
		}
	}))
	defer server.Close()
	start := func(path string) Run {
		c, err := d.SaveCase(apiFixture(server.URL + path))
		if err != nil {
			t.Fatal(err)
		}
		return launchAPI(t, d, LaunchRequest{Workers: 2, CaseIDs: []string{c.ID}})
	}
	first := start("/a")
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("first request not dispatched")
	}
	second := start("/b")
	if b := w.board(); b.Used != 1 || len(b.Active) != 2 || len(entered) != 0 {
		t.Fatal(b)
	}
	if err := d.StopRun(first.ID); err != nil {
		t.Fatal(err)
	}
	select {
	case path := <-entered:
		if path != "/b" {
			t.Fatal(path)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("second request not dispatched")
	}
	close(release)
	if waitAPIRun(t, w, first.ID).Status != "canceled" || waitAPIRun(t, w, second.ID).Status != "passed" || w.board().Used != 0 {
		t.Fatal("batch slot not released")
	}
}

func TestAPIAssertionBoundaries(t *testing.T) {
	for _, a := range []APIAssertion{{Kind: "time", Value: "0"}, {Kind: "time", Value: "1.2"}, {Kind: "status", Value: "20"}, {Kind: "status", Value: "200,"}, {Kind: "exists", Path: "data[-1]"}, {Kind: "equals", Path: ".bad", Value: "0"}} {
		if a.validate() == nil {
			t.Fatal("accepted invalid assertion", a)
		}
	}
	for _, test := range []struct {
		body      string
		assertion APIAssertion
		passed    bool
	}{
		{"{}", APIAssertion{Kind: "time", Value: "1000"}, false},
		{"{}", APIAssertion{Kind: "time", Value: "1001"}, true},
		{"[]", APIAssertion{Kind: "exists", Path: "[0]"}, false},
		{"[null]", APIAssertion{Kind: "exists", Path: "$[0]"}, true},
		{"true", APIAssertion{Kind: "equals", Path: "$", Value: "true"}, true},
		{"[1234567890123456789]", APIAssertion{Kind: "equals", Path: "[0]", Value: "1234567890123456790"}, false},
		{"{\"v\":0.00}", APIAssertion{Kind: "equals", Path: "v", Value: "0"}, true},
		{"{\"v\":1.02e3}", APIAssertion{Kind: "equals", Path: "v", Value: "1020"}, true},
		{"not-json", APIAssertion{Kind: "exists", Path: "$"}, false},
	} {
		checks, kind := evaluateAPI([]APIAssertion{test.assertion}, []byte(test.body), APIStats{Status: 200, Elapsed: 1000})
		if len(checks) != 2 || checks[1].Passed != test.passed || (kind == "") != test.passed {
			t.Errorf("%+v: %+v, %q", test, checks, kind)
		}
	}
}

func TestAPIBackupIsolationAndDefaults(t *testing.T) {
	w, d := apiDesktop(t)
	const origin = "https://example.invalid"
	row, err := d.SaveCase(TestCase{Name: "读取", ProjectID: "default", Mode: "api", URL: origin + "/{id}", API: &APIRequest{Method: "GET", Auth: "apiKey", AuthHeader: "X-Client"}})
	if err != nil || row.API.Assertions == nil || len(row.API.Params) != 1 || !row.API.Params[0].Required || row.API.TimeoutMS != 30000 {
		t.Fatal(row, err)
	}
	if _, err = row.prepareAPI(true); err == nil {
		t.Fatal("allowed empty path")
	}
	row.API.Params[0].Value = "3"
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	ref := APISecretRef{ProjectID: "default", Origin: origin, Auth: "apiKey", AuthHeader: "X-Client"}
	if _, err = d.ManageAPISecret(ref, "save", "local-credential"); err != nil {
		t.Fatal(err)
	}
	if _, err = d.SaveSuite(Suite{Name: "只读接口", CaseIDs: []string{row.ID}, Workers: 1}); err != nil {
		t.Fatal(err)
	}
	reopened, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.shutdown()
	if got, ok := reopened.Library().caseByID(row.ID); !ok || caseVersion(got) != caseVersion(row) {
		t.Fatal(got)
	}
	if ok, e := reopened.apiSecret(ref, "status", ""); !ok || e != nil {
		t.Fatal(ok, e)
	}
	other, err := newWorkbench(w.root, t.TempDir(), w.store)
	if err != nil {
		t.Fatal(err)
	}
	defer other.shutdown()
	if ok, e := other.apiSecret(ref, "status", ""); ok || e != nil {
		t.Fatal("cross-workspace credential", e)
	}
	backup, err := json.Marshal(w.Library().assetBackup())
	if err != nil || strings.Contains(string(backup), "local-credential") {
		t.Fatal("invalid backup", err)
	}
	p, err := d.PreviewBackup(string(backup))
	if err != nil || p.Suites != 1 {
		t.Fatal(p, err)
	}
	if _, err = d.RestoreAssets(string(backup), p.PreviewKey, false); err != nil {
		t.Fatal(err)
	}
	s := w.Library()
	suite := s.Suites[1]
	restored, ok := s.caseByID(suite.CaseIDs[0])
	if !ok || suite.Browser != "api" || restored.ProjectID == ref.ProjectID || digest(restored.API) != digest(row.API) {
		t.Fatal(suite, restored)
	}
	ref.ProjectID = restored.ProjectID
	if found, e := d.ManageAPISecret(ref, "status", ""); found || e != nil {
		t.Fatal("restored case inherited a key", e)
	}
	p2, err := d.PreviewRun(LaunchRequest{SuiteID: suite.ID})
	if err != nil || p2.Cases[0].URL != origin+"/3" {
		t.Fatal(p2, err)
	}
}
