package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

func TestAPIFormAndUpload(t *testing.T) {
	w, d := apiDesktop(t)
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/") {
			if err := r.ParseMultipartForm(10 << 20); err != nil {
				t.Error(err)
				return
			}
			f, h, err := r.FormFile("sample")
			if err != nil {
				t.Error(err)
				return
			}
			defer f.Close()
			b, _ := io.ReadAll(f)
			if string(b) != "file-private" || h.Filename != "样例.txt" {
				t.Error("file mismatch")
			}
		} else if err := r.ParseForm(); err != nil {
			t.Error(err)
		}
		if !slices.Equal(r.PostForm["city"], []string{"成都", "杭州"}) {
			t.Error(r.PostForm)
		}
		out.WriteHeader(200)
	}))
	defer server.Close()
	row := apiFixture(server.URL + "/form")
	row.API.Method = "POST"
	row.API.BodyKind = "form"
	row.API.Form = []APIFormField{{Name: "city", Value: "成都"}, {Name: "city", Value: "杭州"}}
	target, err := d.PreviewAPIRequest(APIDebugInput{Case: row})
	if err != nil || hits.Load() != 0 {
		t.Fatal(target, err)
	}
	response, err := d.SendAPIRequest(APIDebugInput{ID: "form", Case: row, PreviewKey: target.PreviewKey})
	if err != nil || response.Stats.Status != 200 || hits.Load() != 1 {
		t.Fatal(err, response)
	}
	path := filepath.Join(t.TempDir(), "样例.txt")
	if err = os.WriteFile(path, []byte("file-private"), 0600); err != nil {
		t.Fatal(err)
	}
	grant, err := w.grantUpload(server.URL, path)
	if err != nil {
		t.Fatal(err)
	}
	row.API.BodyKind = "multipart"
	row.API.Form = append(row.API.Form, APIFormField{Name: "sample", File: true, Upload: &grant})
	saved, err := d.SaveCase(row)
	if err != nil {
		t.Fatal(err)
	}
	req := LaunchRequest{CaseIDs: []string{saved.ID}, Workers: 1}
	run := waitAPIRun(t, w, launchAPI(t, d, req).ID)
	if hits.Load() != 2 || run.Status != "passed" {
		t.Fatal(run)
	}
	data, _ := json.Marshal([]any{run, w.Library().assetBackup()})
	if strings.Contains(string(data), path) || strings.Contains(string(data), grant.ID) || strings.Contains(string(data), "file-private") {
		t.Fatal("local upload escaped")
	}
	preview, err := d.PreviewRun(req)
	if err != nil || len(preview.Cases[0].Uploads) != 1 {
		t.Fatal(err, preview)
	}
	req.PreviewKey = preview.PreviewKey
	if err = os.WriteFile(path, []byte("file-changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = d.StartRun(req); err == nil || hits.Load() != 2 {
		t.Fatal("changed file was sent", err)
	}
	if _, err = d.PreviewAPIRequest(APIDebugInput{Case: saved}); err == nil {
		t.Fatal("preview must catch changed files")
	}
	if _, err = w.uploadFile("https://different.example", &grant); err == nil {
		t.Fatal("cross-origin upload")
	}
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err = w.uploadFile(server.URL, &grant); err == nil {
		t.Fatal("missing file")
	}
	if err = os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Truncate(path, uploadLimit+1); err != nil {
		t.Fatal(err)
	}
	if _, err = w.grantUpload(server.URL, path); err == nil {
		t.Fatal("oversized file")
	}
}
func TestAPIImportFormTemplate(t *testing.T) {
	doc, err := parseAPIDocument([]byte(`{"openapi":"3.0.3","info":{"title":"表单","version":"1"},"paths":{"/data":{"post":{"requestBody":{"required":true,"content":{"multipart/form-data":{"schema":{"type":"object","required":["sample"],"properties":{"sample":{"type":"string","format":"binary","example":"/private/test"},"tag":{"type":"string"}}}}}},"responses":{"200":{"description":"OK"}}}}}}`), nil)
	if err != nil || len(doc.Operations) != 1 {
		t.Fatal(doc, err)
	}
	op := doc.Operations[0]
	a := op.Request
	if op.Issue != "" || a.BodyKind != "multipart" || len(a.Form) != 2 || !a.Form[0].File || a.Form[0].Upload != nil || a.Form[0].Value != "" || !a.Form[0].Required {
		t.Fatal(op)
	}
}

func TestFormContractSyncRetainsValuesGrantsAndDataBindings(t *testing.T) {
	w, d := apiDesktop(t)
	const origin = "https://orders.example.invalid"
	path := filepath.Join(t.TempDir(), "local.txt")
	if err := os.WriteFile(path, []byte("local file"), 0600); err != nil {
		t.Fatal(err)
	}
	grant, err := w.grantUpload(origin, path)
	if err != nil {
		t.Fatal(err)
	}
	c := apiFixture(origin + "/submit")
	c.Data = "[{\"id\":\"007\"},{\"id\":\"008\"}]"
	c.API.Document = "orders"
	c.API.DataDriven = true
	c.API.BodyKind = "multipart"
	c.API.Method = "POST"
	c.API.Params = []APIParam{{In: "header", Name: "X-TEST", Value: "manual"}}
	c.API.Form = []APIFormField{{Name: "order", Value: "{{data.id}}"}, {Name: "order", Value: "fixed"}, {Name: "photo", File: true, Upload: &grant}, {Name: "old", Value: "keep", Disabled: true}}
	saved, err := d.SaveCase(c)
	if err != nil {
		t.Fatal(err)
	}
	next := APIRequest{Document: "orders", Method: "POST", Auth: "none", BodyKind: "multipart", BodyRequired: true, Params: []APIParam{{In: "header", Name: "X-Test", Required: true, Value: "sample"}}, Form: []APIFormField{{Name: "order", Required: true, Value: "sample"}, {Name: "photo", File: true, Required: true}, {Name: "tag", Value: "sample"}}}
	input := APIImport{ProjectID: c.ProjectID, BaseURL: origin, UpdateContracts: true, Operations: []APIOperation{{Name: "imported", Path: "/submit", Request: next}}}
	res, err := d.ImportAPICases(input)
	if err != nil || res.Updated != 1 || res.Pending != 0 || res.FirstID != saved.ID {
		t.Fatal(res, err)
	}
	current, ok := w.Library().caseByID(saved.ID)
	if !ok {
		t.Fatal("missing case")
	}
	a := current.API
	if len(a.Params) != 1 || a.Params[0].Value != "manual" || !a.Params[0].Required || len(a.Form) != 5 || !a.Form[0].Required || a.Form[1].Value != "fixed" || !a.Form[2].Required || a.Form[2].Upload == nil || *a.Form[2].Upload != grant || a.Form[3] != c.API.Form[3] || a.Form[4].Value != "" || !a.Form[4].Disabled || !a.BodyRequired {
		t.Fatal(a)
	}
	if got, err := w.Library().expandRows([]TestCase{current}, launchOptions{Browser: "api"}); err != nil || len(got) != 2 || got[0].Case.API.Form[0].Value != "007" || got[1].Case.API.Form[0].Value != "008" || a.Form[0].Value != "{{data.id}}" {
		t.Fatal(got, err)
	}
	if len(w.versions(saved.ID)) != 1 {
		t.Fatal("missing revision")
	}
	if res, err = d.ImportAPICases(input); err != nil || res.Skipped != 1 {
		t.Fatal(res, err)
	}
	next.Form[2].Required = true
	input.Operations[0].Request = next
	if res, err = d.ImportAPICases(input); err != nil || res.Updated != 1 || res.Pending != 1 {
		t.Fatal(res, err)
	}
	before, _ := w.Library().caseByID(saved.ID)
	next.Form[0].Required = false
	next.Form[1].File = false
	input.Operations[0].Request = next
	if res, err = d.ImportAPICases(input); err != nil || res.Skipped != 1 {
		t.Fatal(res, err)
	}
	next.BodyKind = "form"
	input.Operations[0].Request = next
	if res, err = d.ImportAPICases(input); err != nil || res.Skipped != 1 {
		t.Fatal(res, err)
	}
	after, _ := w.Library().caseByID(saved.ID)
	if digest(before) != digest(after) {
		t.Fatal("incompatible sync changed the original case")
	}
}
