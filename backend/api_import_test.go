package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

const testAPI3 = `{
 "openapi":"3.1.0", "info":{"title":"订单服务","version":"1"},"servers":[{"url":"/api/{version}","variables":{"version":{"default":"v1"}}}],
 "components":{
   "schemas":{"Order":{"type":"object","required":["count","address"],"properties":{"count":{"type":"integer","example":2},"address":{"type":"object","required":["city"],"properties":{"city":{"type":"string"}}},"password":{"type":"string","example":"never-import-this"}}}},
   "parameters":{"Trace":{"name":"X-Trace","in":"header","example":"abc","schema":{"type":"string"}}},
   "securitySchemes":{"session":{"type":"http","scheme":"bearer"}}
 },
 "paths":{
   "/orders":{"post":{"summary":"创建订单","tags":["订单"],"security":[{"session":[]}],"parameters":[{"$ref":"#/components/parameters/Trace"}],"requestBody":{"required":true,"content":{"application/json":{"schema":{"$ref":"#/components/schemas/Order"}}}},"responses":{"201":{"description":"ok"},"202":{"description":"queued"},"400":{"description":"bad"}}}},
   "/orders/{id}":{"parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"integer"}},{"name":"q","in":"query","example":"first","schema":{"type":"string"}}],"get":{"tags":["订单"],"operationId":"详情","parameters":[{"name":"q","in":"query","example":"second","schema":{"type":"string"}}],"responses":{"default":{"description":"default"}}}},
   "/upload":{"post":{"requestBody":{"content":{"multipart/form-data":{}}},"responses":{"200":{"description":"ok"}}}}
 }
}`
const testAPI2 = `{
 "swagger":"2.0", "info":{"title":"示例","version":"2"}, "host":"local.example:8765", "schemes":["http"],"basePath":"/api/v2",
 "definitions":{"Input":{"type":"object","example":{"page":1}}},"securityDefinitions":{"Key":{"type":"apiKey","in":"header","name":"X-Project-Key"}},"security":[{"Key":[]}],
 "paths":{"/find":{"post":{"tags":["查询"],"parameters":[{"in":"body","name":"payload","required":true,"schema":{"$ref":"#/definitions/Input"}}],"responses":{"200":{"description":"ok"}}}}}
}`

func TestAPISpecVersions(t *testing.T) {
	d := &Desktop{client: &localClient{direct: newTestApp(t)}}
	for _, v := range []string{"3.0.3", "3.1.0", "3.2.0"} {
		doc, err := d.PreviewAPIDocument("", strings.Replace(testAPI3, "3.1.0", v, 1))
		if err != nil || doc.Version != "OpenAPI "+v || doc.BaseURL != "/api/v1" || len(doc.Operations) != 3 {
			t.Fatal(v, doc, err)
		}
		create, get, file := doc.Operations[0], doc.Operations[1], doc.Operations[2]
		if create.Request.Auth != "bearer" || create.Request.Params[0].Value != "abc" || create.Request.Assertions[0].Value != "201,202" || strings.Contains(create.Request.Body, "never-import") || !strings.Contains(create.Pending, "/address/city") {
			t.Fatal(create)
		}
		if get.Name != "详情" || get.Request.Assertions[0].Value != "2xx" || len(get.Request.Params) != 2 || get.Request.Params[0].Value != "second" || get.Pending == "" || file.Issue == "" {
			t.Fatal(get, file)
		}
	}
	doc, err := d.PreviewAPIDocument("", testAPI2)
	if err != nil || len(doc.Operations) != 1 || doc.BaseURL != "http://local.example:8765/api/v2" {
		t.Fatal(doc, err)
	}
	op := doc.Operations[0]
	if op.Issue != "" || op.Request.Auth != "apiKey" || op.Request.AuthHeader != "X-Project-Key" || !strings.Contains(op.Request.Body, "page") || op.Request.Assertions[0].Value != "200" {
		t.Fatal(op)
	}
}
func TestAPIImportAtomic(t *testing.T) {
	w := newTestApp(t)
	d := &Desktop{client: &localClient{direct: w}}
	var docs, requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v3/api-docs" {
			docs.Add(1)
			fmt.Fprint(out, testAPI3)
			return
		}
		requests.Add(1)
		fmt.Fprint(out, "{}")
	}))
	defer server.Close()
	doc, err := d.PreviewAPIDocument(server.URL+"/v3/api-docs", "")
	if err != nil || doc.BaseURL != server.URL+"/api/v1" {
		t.Fatal(doc, err)
	}
	state := w.Library()
	input := APIImport{BaseURL: doc.BaseURL, Operations: doc.Operations, ProjectID: "default"}
	if _, err = d.ImportAPICases(input); err == nil || digest(w.Library()) != digest(state) {
		t.Fatal("invalid last item was not atomic")
	}
	input.Operations = input.Operations[:2]
	imported, err := d.ImportAPICases(input)
	if err != nil || imported.Added != 2 || imported.Pending != 2 || len(w.Library().Projects) != 2 {
		t.Fatal(imported, err)
	}
	row := w.Library().Cases[0]
	if row.ID != imported.FirstID || row.URL != server.URL+"/api/v1/orders" || row.ProjectID != w.Library().Projects[1].ID || w.Library().Projects[1].ParentID != "default" {
		t.Fatal(row)
	}
	req := LaunchRequest{CaseIDs: []string{row.ID}, Workers: 1}
	plan, err := d.PreviewRun(req)
	if err != nil || plan.Cases[0].Issue == "" || plan.Browser != "api" || !plan.Cases[0].Write {
		t.Fatal(plan, err)
	}
	req.PreviewKey = plan.PreviewKey
	if _, err = d.StartRun(req); err == nil {
		t.Fatal("ran incomplete template")
	}
	copy := *row.API
	copy.Body = `{"count":2,"address":{"city":"杭州"}}`
	row.API = &copy
	row.Name = "我改过的订单"
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	if _, err = d.StartRun(req); err == nil {
		t.Fatal("stale launch")
	}
	imported, err = d.ImportAPICases(input)
	if err != nil || imported.Skipped != 2 || imported.Added != 0 || w.Library().Cases[0].Name != row.Name {
		t.Fatal(imported, err)
	}
	if page, err := d.Search(SearchQuery{Query: "POST orders", Kind: "case"}); err != nil || len(page.Hits) != 1 {
		t.Fatal(err, page)
	}
	input.Operations = slices.Clone(input.Operations[:1])
	input.Operations[0].Request.Method = "PATCH"
	if result, e := d.ImportAPICases(input); e != nil || result.Added != 1 {
		t.Fatal(result, e)
	}
	for _, raw := range []string{"<html>Swagger UI</html>", "[]", "{}", strings.Replace(testAPI3, "#/components/schemas/Order", server.URL+"/external.json", 1), strings.Replace(testAPI2, "#/definitions/Input", server.URL+"/outside", 1)} {
		if _, err = d.PreviewAPIDocument("", raw); err == nil {
			t.Fatal("unsupported document accepted")
		}
	}
	if docs.Load() != 1 || requests.Load() != 0 {
		t.Fatal("import sent requests", docs.Load(), requests.Load())
	}
}

func TestAPISwaggerForms(t *testing.T) {
	raw := `
{
 "swagger":"2.0","info":{"title":"forms","version":"1"},"basePath":"/v1",
 "parameters":{"File":{"in":"formData","type":"file","name":"attachment","required":true}},
 "paths":{
  "/file":{"post":{"parameters":[{"$ref":"#/parameters/File"}],"responses":{"200":{"description":"ok"}}}},
  "/form":{"post":{"parameters":[{"in":"formData","name":"value","type":"string"}],"responses":{"200":{"description":"ok"}}}},
  "/json":{"post":{"parameters":[{"in":"body","name":"payload","schema":{"type":"string","example":"hello"}}],"responses":{"201":{"description":"ok"}}}}
 }
}`
	doc, err := readAPIDocument(t.Context(), "", raw)
	if err != nil || doc.BaseURL != "/v1" || len(doc.Operations) != 3 {
		t.Fatal(doc, err)
	}
	for _, op := range doc.Operations {
		if op.Issue != "" {
			t.Fatal(op)
		}
		switch op.Path {
		case "/file":
			if op.Request.BodyKind != "multipart" || len(op.Request.Form) != 1 || !op.Request.Form[0].File || !op.Request.Form[0].Required || op.Request.Form[0].Upload != nil || !strings.Contains(op.Pending, "选择文件") {
				t.Fatal(op)
			}
		case "/form":
			if op.Request.BodyKind != "form" || len(op.Request.Form) != 1 || op.Request.Form[0].Name != "value" || !op.Request.Form[0].Disabled || op.Request.Form[0].File {
				t.Fatal(op)
			}
		case "/json":
			if op.Pending != "" || op.Request.Body != "\"hello\"" || len(op.Request.Form) != 0 {
				t.Fatal(op)
			}
		default:
			t.Fatal(op)
		}
	}
}

func TestAPIRequiredArrayAndServers(t *testing.T) {
	raw := `{
 "openapi":"3.1.0", "info":{"title":"details","version":"1"},
 "servers":[{"url":"https://api.example.invalid/v1"}],
 "components":{"schemas":{
  "Item":{"type":"object","required":["id","nested/key","generated"],"properties":{"id":{"type":"integer","examples":[45]},"generated":{"type":"string","readOnly":true}}},
  "Items":{"type":"array","items":{"$ref":"#/components/schemas/Item"}},
  "Request":{"type":"object","allOf":[{"type":"object","properties":{"items":{"$ref":"#/components/schemas/Items"}}}],"required":["items"],"properties":{"extra":{"type":"object","required":["value"]}}}
 }},
 "paths":{
   "/details":{"servers":[{"url":"https://path.example.invalid/v2"}],
    "get":{"responses":{"200":{"description":"ok"}}},
    "post":{"servers":[{"url":"https://operation.example.invalid/v3"}],"requestBody":{"required":true,"content":{"application/problem+json":{"schema":{"$ref":"#/components/schemas/Request"}}}},"responses":{"2XX":{"description":"ok"}}}
   }
 }
}`
	doc, err := readAPIDocument(t.Context(), "", raw)
	if err != nil || len(doc.Operations) != 2 || doc.BaseURL != "https://api.example.invalid/v1" || doc.Operations[0].BaseURL != "https://path.example.invalid/v2" {
		t.Fatal(doc, err)
	}
	op := doc.Operations[1]
	if op.BaseURL != "https://operation.example.invalid/v3" || op.Issue != "" || op.Pending == "" || !strings.Contains(op.Request.Body, "45") || strings.Contains(op.Request.Body, "generated") {
		t.Fatal(op)
	}
	c := TestCase{Name: op.Name, Mode: "api", URL: op.BaseURL + op.Path, API: &op.Request}
	for _, body := range []string{`{}`, `{"items":[{}]}`, `{"items":[{"id":1,"nested/key":true},{"id":2}]}`, `{"items":[],"extra":{}}`} {
		c.API.Body = body
		if _, err = c.prepareAPI(true); err == nil {
			t.Errorf("missing required field in %s accepted", body)
		}
	}
	c.API.Body = `{"items":[{"id":1,"nested/key":false},{"id":2,"nested/key":0}]}`
	req, err := c.prepareAPI(true)
	if err != nil || req.Header.Get("Content-Type") != "application/problem+json" {
		t.Fatal(req, err)
	}
}

func TestAPIAuthenticationAndQueryExamples(t *testing.T) {
	raw := `{
 "openapi":"3.0.3", "info":{"title":"auth","version":"1"},
 "components":{"securitySchemes":{
   "legacy":{"type":"apiKey","in":"query","name":"project_pass"},
   "custom":{"type":"apiKey","in":"header","name":"X-Project-Pass"},
   "bearer":{"type":"http","scheme":"bearer"},
   "basic":{"type":"http","scheme":"basic"}
 }},
 "security":[{"basic":[]}],
 "paths":{
  "/a":{"get":{"responses":{"200":{"description":"ok"}}}},
  "/b":{"get":{"security":[{"custom":[],"bearer":[]}],"responses":{"200":{"description":"ok"}}}},
  "/c":{"get":{"security":[{"basic":[]},{"bearer":[]}],"parameters":[{"name":"project_pass","in":"query","example":"discard-me"},{"name":"X-Project-Pass","in":"header","example":"discard-me"},{"name":"tag","in":"query","example":["a","b"]},{"name":"ids","in":"query","explode":false,"example":[1,2]}],"responses":{"200":{"description":"ok"}}}},
  "/d":{"get":{"security":[],"responses":{"200":{"description":"ok"}}}}
 }
}`
	doc, err := readAPIDocument(t.Context(), "", raw)
	if err != nil || len(doc.Operations) != 4 {
		t.Fatal(doc, err)
	}
	for _, op := range doc.Operations[:2] {
		if op.Request.Auth != "pending" || op.Issue != "" || !strings.Contains(op.Pending, "认证") {
			t.Fatal(op)
		}
	}
	op := doc.Operations[2]
	row := TestCase{Mode: "api", URL: "https://service.invalid" + op.Path, API: &op.Request}
	req, err := row.prepareAPI(true)
	if err != nil || op.Request.Auth != "bearer" || len(op.Request.Params) != 3 || req.Header.Get("X-Project-Pass") != "" || !slices.Equal(req.URL.Query()["tag"], []string{"a", "b"}) || req.URL.Query().Get("ids") != "1,2" {
		t.Fatal(op, err)
	}
	if doc.Operations[3].Request.Auth != "none" || doc.Operations[3].Pending != "" {
		t.Fatal(doc.Operations[3])
	}
}

func TestAPIOverrideDoesNotFallBackToRootServer(t *testing.T) {
	const spec = `{"openapi":"3.0.3","info":{"title":"sites","version":"1"},"servers":[{"url":"https://production.invalid/api"}],
		"paths":{"/item":{"servers":[{"url":"/"}],"get":{"responses":{"200":{"description":"ok"}}},
		"put":{"servers":[{"url":"/v2"}],"responses":{"200":{"description":"ok"}}}}}}`
	file, err := readAPIDocument(t.Context(), "", spec)
	if err != nil || file.Operations[0].BaseURL != "/" || file.Operations[1].BaseURL != "/v2" {
		t.Fatal(file, err)
	}
	w, d := apiDesktop(t)
	before := digest(w.Library())
	in := APIImport{ProjectID: "default", Operations: file.Operations, BaseURL: file.BaseURL}
	if _, err = d.ImportAPICases(in); err == nil || digest(w.Library()) != before {
		t.Fatal("unresolved override was silently ignored")
	}
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api-docs" {
			t.Error("unexpected operation request")
		}
		fmt.Fprint(out, spec)
	}))
	defer server.Close()
	remote, err := d.PreviewAPIDocument(server.URL+"/api-docs", "")
	if err != nil || remote.Operations[0].BaseURL != server.URL || remote.Operations[1].BaseURL != server.URL+"/v2" {
		t.Fatal(remote, err)
	}
	in.Operations = remote.Operations
	res, err := d.ImportAPICases(in)
	if err != nil || res.Added != 2 {
		t.Fatal(res, err)
	}
	rows := w.Library().Cases
	if rows[0].URL != server.URL+"/item" || rows[1].URL != server.URL+"/v2/item" {
		t.Fatal(rows[:2])
	}
}

func TestAPIImportNumberPrecision(t *testing.T) {
	const spec = `{"openapi":"3.1.0","info":{"title":"IDs","version":"1"},
	"components":{"examples":{"Order":{"value":{"id":1234567890123456789,"number":1234567890123456790,"text":"1234567890123456789"}}}},
	"paths":{"/orders/{id}":{"post":{"parameters":[{"in":"path","name":"id","required":true,"schema":{"type":"integer","example":1234567890123456789}}],"requestBody":{"content":{"application/json":{"examples":{"order":{"$ref":"#/components/examples/Order"}}}}},"responses":{"200":{"description":"ok"}}}}}}`
	doc, err := readAPIDocument(t.Context(), "", spec)
	if err != nil || len(doc.Operations) != 1 {
		t.Fatal(doc, err)
	}
	r := doc.Operations[0].Request
	if r.Params[0].Value != "1234567890123456789" || !strings.Contains(r.Body, `"id": 1234567890123456789`) || !strings.Contains(r.Body, `"number": 1234567890123456790`) || !strings.Contains(r.Body, `"text": "1234567890123456789"`) {
		t.Fatalf("%#v", r)
	}
}
