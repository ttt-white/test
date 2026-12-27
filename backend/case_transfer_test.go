package main

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

func transferCases() CaseBundle {
	const target = "https://example.invalid/order"
	return CaseBundle{
		Projects: []Project{{ID: "sub", ParentID: "default", Name: "回归"}, {ID: "default", Name: "订单"}},
		SharedSteps: []SharedStep{
			{ID: "a", Name: "登录", Kind: "ai", Body: "选择账号"},
			{ID: "s", Name: "打开", Kind: "script", Body: "await page.title()"},
			{ID: "e", Name: "定位", Kind: "ego", Body: "await page.snapshot()"},
		},
		Cases: []TestCase{
			{ID: "todo-add", ProjectID: "sub", Name: "添加订单", URL: target, Mode: "ai", HasLogin: true, Steps: "{{step:a}}\n填写 {{data.item}}", Expected: "订单已添加", Data: "[{\"item\":\"键盘\"}]"},
			{ID: "script", ProjectID: "sub", Name: "脚本", URL: target, Mode: "script", Script: "// {{step:s}}", EgoScript: "// {{step:e}}"},
			{ID: "yaml", Name: "用例脚本", URL: target, Mode: "yaml", YAML: "web:\n  url: " + target + "\ntasks:\n  - flow:\n      - aiAct: \"{{step:a}}\"\n"},
			{ID: "api", Name: "接口", URL: target + "/{id}", Mode: "api", API: &APIRequest{Method: "GET", Auth: "bearer", Assertions: []APIAssertion{{Kind: "status", Value: "200"}}}},
		},
	}
}

func TestCaseImportCopiesAndPersists(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	if _, err := d.SaveSharedStep(SharedStep{Name: "登录", Kind: "ai", Body: "本机步骤"}); err != nil {
		t.Fatal(err)
	}
	w.state.Agent = AgentSettings{Enabled: true, Grants: []ProjectGrant{{ProjectID: "default", Read: true, Descendants: true}}}
	original := w.Library()
	source := transferCases()
	first, err := d.ImportCases(source, true, "")
	if err != nil {
		t.Fatal(err)
	}
	next := w.Library()
	offset := len(original.Cases)
	if len(next.Cases) != offset+4 || len(next.Projects) != len(original.Projects)+3 || len(next.SharedSteps) != 4 || len(next.Versions) != 0 {
		t.Fatal("incomplete or destructive import")
	}
	if !reflect.DeepEqual(original.Cases, next.Cases[:offset]) || !reflect.DeepEqual(original.SharedSteps, next.SharedSteps[:1]) || !source.Cases[0].HasLogin {
		t.Fatal("input or existing library was modified")
	}
	added := next.Cases[offset:]
	root := next.Projects[len(original.Projects)]
	if root.Name != "导入用例" || root.ParentID != "" || added[0].ID != first || added[0].ID == source.Cases[0].ID || added[0].HasLogin || !next.within(added[0].ProjectID, root.ID) || next.grant(added[0].ProjectID).Read || added[2].ProjectID != root.ID {
		t.Fatal("import did not isolate IDs, login or grants")
	}
	if len(w.store.(memoryKeys)) > 0 || next.SharedSteps[1].Name != "登录 (2)" || added[0].Data != source.Cases[0].Data {
		t.Fatal("unexpected data, step or key change")
	}
	for i, c := range added[:3] {
		for _, browser := range []string{"headed", "ego"} {
			resolved, err := next.expandShared(c, browser)
			if err != nil || strings.Contains(resolved.Steps+resolved.YAML, "{{step:") || i == 1 && (browser == "ego" && resolved.EgoScript != "await page.snapshot()" || browser == "headed" && resolved.Script != "await page.title()") {
				t.Fatal(err, resolved)
			}
		}
	}
	if a := added[3].API; a.Auth != "bearer" || len(a.Params) != 1 || !a.Params[0].Required || a.Assertions[0].Value != "200" {
		t.Fatal(a)
	}
	if _, err = added[3].prepareAPI(true); err == nil {
		t.Fatal("missing path value should stay pending")
	}
	again, err := d.ImportCases(source, true, "")
	if err != nil || first == again || w.Library().Projects[len(next.Projects)].Name != "导入用例 (2)" {
		t.Fatal(again, err)
	}
	onDisk, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	defer onDisk.shutdown()
	if !reflect.DeepEqual(onDisk.Library().Cases, w.Library().Cases) {
		t.Fatal("reopening changed imported cases")
	}
}

func TestCaseImportIntoTarget(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	for _, dest := range []string{"default", ""} {
		before := w.Library()
		input := transferCases()
		first, err := d.ImportCases(input, false, dest)
		if err != nil {
			t.Fatal(err)
		}
		after := w.Library()
		if len(after.Projects) != len(before.Projects) || after.Cases[len(before.Cases)].ID != first {
			t.Fatal("unexpected project or first case")
		}
		for _, row := range after.Cases[len(before.Cases):] {
			if row.ProjectID != dest {
				t.Fatal("wrong target", row)
			}
		}
	}
}

func TestCaseImportRejectsInvalidBatch(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	if _, err := d.SaveProject(Project{Name: "原有项目"}, ""); err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(w.Library())
	stored, err := os.ReadFile(w.path())
	if err != nil {
		t.Fatal(err)
	}
	rev := w.generation
	for name, change := range map[string]func(*CaseBundle){
		"empty":                 func(b *CaseBundle) { b.Cases = nil },
		"duplicate":             func(b *CaseBundle) { b.Cases[1].ID = b.Cases[0].ID },
		"missing parent":        func(b *CaseBundle) { b.Projects[1].ParentID = "gone" },
		"cycle":                 func(b *CaseBundle) { b.Projects[1].ParentID = "sub" },
		"duplicate group":       func(b *CaseBundle) { b.Projects = append(b.Projects, Project{ID: "duplicate", Name: " 订单 "}) },
		"missing step":          func(b *CaseBundle) { b.SharedSteps = b.SharedSteps[:2] },
		"wrong step kind":       func(b *CaseBundle) { b.SharedSteps[1].Kind = "ego" },
		"bad data":              func(b *CaseBundle) { b.Cases[1].Data = "[{}]" },
		"bad URL":               func(b *CaseBundle) { b.Cases[1].URL = "file:///example" },
		"no name":               func(b *CaseBundle) { b.Cases[2].Name = " " },
		"invalid YAML":          func(b *CaseBundle) { b.Cases[2].YAML = "tasks: [" },
		"different YAML target": func(b *CaseBundle) { b.Cases[2].URL = "https://another.invalid" },
		"bad API":               func(b *CaseBundle) { b.Cases[3].API.Method = "BAD" },
	} {
		t.Run(name, func(t *testing.T) {
			b := transferCases()
			change(&b)
			if _, err := d.ImportCases(b, true, ""); err == nil {
				t.Fatal("invalid import accepted")
			}
		})
	}
	if _, err := d.ImportCases(transferCases(), false, "gone"); err == nil {
		t.Fatal("deleted project accepted")
	}
	current, _ := json.Marshal(w.Library())
	onDisk, err := os.ReadFile(w.path())
	if err != nil || string(before) != string(current) || string(stored) != string(onDisk) || w.generation != rev {
		t.Fatal("failed batch made changes", err)
	}
}
