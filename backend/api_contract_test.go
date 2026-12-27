package main

import (
	"fmt"
	"strings"
	"testing"
)

const contractFixture = `{"openapi":"%s","info":{"title":"Order","version":"2"},"servers":[{"url":"https://orders.example.invalid"}],"components":{"schemas":{"Order":{"type":"object","required":["id","state"],"properties":{"id":{"type":"integer","example":1234567890123456789},"state":{"type":"string","enum":["ready","shipped"],"description":"internal-only"}}}}},"paths":{"/orders":{"get":{"responses":{"200":{"description":"test","content":{"application/json":{"schema":{"$ref":"#/components/schemas/Order"}}}}}}}}}`

func TestAPIContract(t *testing.T) {
	for _, ver := range []string{"3.0.3", "3.1.0", "3.2.0"} {
		doc, err := parseAPIDocument([]byte(fmt.Sprintf(contractFixture, ver)), nil)
		if err != nil {
			t.Fatal(err)
		}
		op := doc.Operations[0]
		s := op.Request.Contract
		if s == "" || !op.Request.CheckContract || strings.Contains(s, "123456789") || strings.Contains(s, "internal-only") {
			t.Fatal(ver, op.ContractIssue, s)
		}
		for _, v := range []struct {
			status             int
			media, body, issue string
		}{
			{200, "application/json; charset=utf-8", `{"id":1,"state":"ready"}`, ""},
			{200, "application/json", `{"state":"ready"}`, "id"},
			{200, "application/json", `{"id":"private-value","state":"ready"}`, "id"},
			{200, "application/json", `{"id":1,"state":"private-value"}`, "state"},
			{200, "text/plain", "{}", "媒体类型"}, {201, "application/json", "{}", "状态码"},
		} {
			check := checkContract(s, v.status, v.media, []byte(v.body))
			if check.Passed != (v.issue == "") || !strings.Contains(check.Error, v.issue) || strings.Contains(check.Error, "private-value") {
				t.Errorf("%s %v: %+v", ver, v, check)
			}
		}
	}
}
func TestAPIUpdateContract(t *testing.T) {
	w, d := apiDesktop(t)
	doc, err := parseAPIDocument([]byte(fmt.Sprintf(contractFixture, "3.0.3")), nil)
	if err != nil {
		t.Fatal(err)
	}
	input := APIImport{BaseURL: doc.BaseURL, Operations: doc.Operations, ProjectID: "default"}
	res, err := d.ImportAPICases(input)
	if err != nil || res.Added != 1 {
		t.Fatal(err, res)
	}
	row := w.Library().Cases[0]
	row.Name = "我的订单"
	a := *row.API
	a.Assertions = []APIAssertion{{Kind: "exists", Path: "state"}}
	row.API = &a
	if _, err = d.SaveCase(row); err != nil {
		t.Fatal(err)
	}
	input.Operations[0].Request.Contract = strings.ReplaceAll(row.API.Contract, "ready", "created")
	input.Operations[0].Request.Params = []APIParam{{In: "query", Name: "id", Required: true}}
	if r, err := d.ImportAPICases(input); err != nil || r.Skipped != 1 {
		t.Fatal(err, r)
	}
	input.UpdateContracts = true
	if r, err := d.ImportAPICases(input); err != nil || r.Updated != 1 || r.Pending != 1 {
		t.Fatal(err, r)
	}
	got := w.Library().Cases[0]
	if got.Name != row.Name || got.ID != row.ID || got.API.Assertions[0].Kind != "exists" || !strings.Contains(got.API.Contract, "created") {
		t.Fatal(got)
	}
}

func TestAPIContractRedactsDynamicKeys(t *testing.T) {
	for _, ver := range []string{"3.0.3", "3.1.0", "3.2.0"} {
		spec := fmt.Sprintf(`{"openapi":"%s","info":{"title":"Test","version":"1"},"paths":{"/response":{"get":{"responses":{"200":{"description":"ok","content":{"application/json":{"schema":{"type":"object","properties":{"orders":{"type":"object","additionalProperties":{"type":"integer"}},"state":{"type":"string","enum":["customer42"]},"accessToken":{"type":"integer"}}}}}}}}}}}`, ver)
		for _, tc := range []struct{ body, path string }{
			{`{"orders":{"customer42":"private-value"}}`, "$.orders[*]"},
			{`{"accessToken":"private-value"}`, "$[*]"},
		} {
			check := checkContract(spec, 200, "application/json", []byte(tc.body))
			if check.Passed || !strings.Contains(check.Error, tc.path) || strings.Contains(check.Error, "private-value") || strings.Contains(check.Error, "customer42") || strings.Contains(check.Error, "accessToken") {
				t.Errorf("%s: %+v", ver, check)
			}
		}
	}
}
