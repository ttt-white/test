package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestFlowBindings(t *testing.T) {
	w, d := apiDesktop(t)
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		key := strings.Split(r.URL.Path, "/")[1]
		id := map[string]string{"first": "1234567890123456789", "second": "1234567890123456790"}[key]
		if strings.HasSuffix(r.URL.Path, "/create") {
			fmt.Fprintf(out, `{"data":{"id":%s,"ok":true}}`, id)
			return
		}
		data, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/"+key+"/"+id || r.URL.Query().Get("order") != id || string(data) != `{"id":`+id+`,"ok":true}` {
			t.Errorf("binding mismatch %v %s", r.URL, data)
		}
		fmt.Fprint(out, `{"success":true}`)
	}))
	defer srv.Close()
	var refs []APIFlowRef
	for _, key := range []string{"first", "second"} {
		_, ref := flowFixture(t, w, key, srv.URL, ObservedCall{Method: "POST", Path: "/" + key + "/create", Status: 200}, ObservedCall{Method: "POST", Path: "/" + key + "/{param1}", Status: 200, Query: []string{"order"}, Body: true})
		f, err := d.APIFlow(ref)
		if err != nil {
			t.Fatal(err)
		}
		f.Steps[0].Request.Extracts = []APIExtraction{{Name: "order", Path: "data.id"}, {Name: "ok", Path: "data.ok"}}
		for i := range f.Steps[1].Request.Params {
			f.Steps[1].Request.Params[i].Value = "{{flow.order}}"
		}
		f.Steps[1].Request.Body = `{"id":"{{flow.order}}","ok":"{{flow.ok}}"}`
		if _, err = d.SaveAPIFlow(f); err != nil {
			t.Fatal(err)
		}
		refs = append(refs, ref)
	}
	in := LaunchRequest{Flows: refs, Workers: 2}
	run := waitAPIRun(t, w, launchAPI(t, d, in).ID)
	data, _ := json.Marshal(run)
	if strings.Contains(string(data), "12345678901234567") || requests.Load() != 4 || run.Status != "passed" {
		t.Fatal(string(data))
	}
	f, _ := d.APIFlow(refs[0])
	f.Steps[0].Request.Extracts[0].Path = "data.absent"
	if _, err := d.SaveAPIFlow(f); err != nil {
		t.Fatal(err)
	}
	in.Flows = refs[:1]
	run = waitAPIRun(t, w, launchAPI(t, d, in).ID)
	if run.Cases[0].FailureKind != "变量提取" || run.Cases[1].Status != "skipped" || requests.Load() != 5 {
		t.Fatal(run)
	}
	f, _ = d.APIFlow(refs[0])
	f.Steps[0].Disabled = true
	if _, err := d.SaveAPIFlow(f); err != nil {
		t.Fatal(err)
	}
	if _, err := d.PreviewRun(in); err == nil || requests.Load() != 5 {
		t.Fatal("undefined variable not blocked", err)
	}
	for _, path := range []string{"data.token", "password", "$.secret", "session.id"} {
		if (APIRequest{Extracts: []APIExtraction{{Name: "field", Path: path}}}).validateExtractions() == nil {
			t.Fatal("sensitive extraction", path)
		}
	}
}
func TestAPIDataBindingAndRetry(t *testing.T) {
	w, d := apiDesktop(t)
	var count atomic.Int32
	var repaired atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		count.Add(1)
		data, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/order/007" && string(data) != `{"n":0,"ok":true}` {
			t.Error(string(data))
		}
		if r.URL.Path == "/order/008" && !repaired.Load() {
			out.WriteHeader(500)
		}
	}))
	defer server.Close()
	row := apiFixture(server.URL + "/order/{id}")
	row.API.Method = "POST"
	row.API.Body = `{"n":"{{data.count}}","ok":"{{data.ok}}"}`
	row.API.Params = []APIParam{{In: "path", Name: "id", Value: "{{data.id}}"}}
	row.Data = `[{"id":"007","ok":true,"count":0},{"id":"008","ok":false,"count":1}]`
	if _, err := d.SaveCase(row); err == nil {
		t.Fatal("unintentional data expansion")
	}
	row.API.DataDriven = true
	saved, err := d.SaveCase(row)
	if err != nil {
		t.Fatal(err)
	}
	in := LaunchRequest{CaseIDs: []string{saved.ID}, Workers: 2}
	p, err := d.PreviewRun(in)
	if err != nil || len(p.Cases) != 2 || p.Cases[0].URL != server.URL+"/order/007" || count.Load() != 0 {
		t.Fatal(p, err)
	}
	debug := APIDebugInput{Case: saved, DataRow: 2}
	target, err := d.PreviewAPIRequest(debug)
	if err != nil || target.URL != p.Cases[1].URL {
		t.Fatal(target, err)
	}
	r := waitAPIRun(t, w, launchAPI(t, d, in).ID)
	if r.Status != "failed" || r.Cases[1].Status != "failed" || r.Cases[0].Status != "passed" {
		t.Fatal(r)
	}
	repaired.Store(true)
	retry := waitAPIRun(t, w, launchAPI(t, d, LaunchRequest{RetryID: r.ID}).ID)
	if retry.Status != "passed" || len(retry.Cases) != 1 || retry.Cases[0].ID != r.Cases[1].ID || count.Load() != 3 {
		t.Fatal(retry)
	}
	saved.Data = `[{"id":"007","count":1,"ok":true},{"id":"008"}]`
	if _, err := d.SaveCase(saved); err != nil {
		t.Fatal(err)
	}
	if _, err := d.PreviewRun(in); err == nil || !strings.Contains(err.Error(), "缺少数据列") || count.Load() != 3 {
		t.Fatal(err)
	}
}
func TestAPIAdditionalChecks(t *testing.T) {
	body := []byte(`{"a":[1,"X"],"s":"中文","id":1234567890123456789,"n":-0.023}`)
	for _, tc := range []struct {
		kind, path, val string
		pass            bool
	}{
		{"type", "a", "array", true}, {"contains", "a", "1.0", true}, {"contains", "s", "中", true}, {"length", "s", "2", true}, {"length", "a", "3", false}, {"range", "id", "[1234567890123456789,1234567890123456789]", true}, {"range", "id", "[1234567890123456790,1e28]", false}, {"range", "n", "[-0.03,-0.02]", true}, {"matches", "s", "^中", true}, {"header", "x-order", "ok", true}, {"header", "x-order", "absent", false},
	} {
		a := APIAssertion{Kind: tc.kind, Path: tc.path, Value: tc.val}
		if err := a.validate(); err != nil {
			t.Fatal(tc, err)
		}
		checks, _ := evaluateAPI([]APIAssertion{a}, body, APIStats{Status: 200}, http.Header{"X-Order": {"ok"}})
		if checks[1].Passed != tc.pass {
			t.Errorf("%v: %+v", tc, checks)
		}
	}
}
