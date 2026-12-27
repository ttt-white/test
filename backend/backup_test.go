package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBackupRoundTrip(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	step, err := d.SaveSharedStep(SharedStep{Name: "打开", Kind: "script", Body: "await page.title()"})
	if err != nil {
		t.Fatal(err)
	}
	c, err := d.SaveCaseWithLogin(TestCase{Name: "测试", Mode: "script", URL: "https://example.org", Script: "// {{step:" + step.ID + "}}", ProjectID: "default"}, LoginChange{Target: "https://example.org", Username: "private-user", Password: "private-password"})
	if err != nil {
		t.Fatal(err)
	}
	env, err := d.SaveEnvironment(SiteEnvironment{Name: "开发", Mappings: []SiteMapping{{"https://example.org", "https://qa.example.org"}}})
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "回归", CaseIDs: []string{c.ID}, EnvironmentID: env.ID, Workers: 2, Browser: "headless"})
	if err != nil {
		t.Fatal(err)
	}
	w.mu.Lock()
	w.state.Agent = AgentSettings{Enabled: true, Workers: 3, Grants: []ProjectGrant{{ProjectID: "default", Read: true, Descendants: true}}}
	w.state.Providers = []Provider{{ID: "private-provider", KeyName: "private-key"}}
	w.mu.Unlock()
	original := w.Library()
	backup := original.assetBackup()
	if !original.Cases[0].HasLogin || backup.Cases[0].HasLogin {
		t.Fatal("mutation or retained login flag")
	}
	dump, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	source := string(dump)
	for _, frag := range []string{"private-", "hasLogin", "grants", "providers", "versions", "drafts"} {
		if strings.Contains(source, frag) {
			t.Fatalf("unexpected field %q", frag)
		}
	}
	p, err := d.PreviewBackup(source)
	if err != nil || p.Missing != 0 || p.Suites != 1 || p.Steps != 1 || p.Cases != len(original.Cases) || len(w.Library().Cases) != p.Cases {
		t.Fatal(p, err)
	}
	if err = d.SaveRunSettings(RunSettings{Workers: 1, Video: "off"}); err != nil {
		t.Fatal(err)
	}
	if _, err = d.RestoreAssets(source, p.PreviewKey, true); err == nil {
		t.Fatal("stale confirmation")
	}
	p, err = d.PreviewBackup(source)
	if err != nil {
		t.Fatal(err)
	}
	r, err := d.RestoreAssets(source, p.PreviewKey, false)
	if err != nil || r.Group != p.Group {
		t.Fatal(r, err)
	}
	cur := w.Library()
	if len(cur.Cases) != 2*len(original.Cases) || len(cur.Suites) != 2 || !cur.Cases[0].HasLogin || cur.Agent.Workers != 1 || cur.Video != "off" {
		t.Fatal("destructive restore")
	}
	copied := cur.Suites[1]
	if copied.ID == suite.ID || copied.Name == suite.Name || copied.CaseIDs[0] == c.ID || copied.EnvironmentID == env.ID {
		t.Fatal(copied)
	}
	saved, ok := cur.caseByID(copied.CaseIDs[0])
	if !ok || saved.HasLogin || cur.grant(saved.ProjectID).Read || saved.Script != "// {{step:"+cur.SharedSteps[1].ID+"}}" {
		t.Fatal(saved)
	}
	preview, err := d.PreviewRun(LaunchRequest{SuiteID: copied.ID})
	if err != nil || preview.Cases[0].URL != "https://qa.example.org" || preview.Cases[0].Issue != "" {
		t.Fatal(preview, err)
	}
	backup.Suites[0].CaseIDs = []string{"gone"}
	dump, _ = json.Marshal(backup)
	source = string(dump)
	p, err = d.PreviewBackup(source)
	if err != nil || p.Missing != 1 {
		t.Fatal(p, err)
	}
	if _, err = d.RestoreAssets(source, p.PreviewKey, true); err != nil || w.board().Limit != 3 || w.Library().Video != "all" {
		t.Fatal(err)
	}
	if _, err = d.PreviewRun(LaunchRequest{SuiteID: w.Library().Suites[2].ID}); err == nil {
		t.Fatal("silently accepted missing member")
	}
}
func TestBackupRejectsInvalidReferences(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	for _, source := range []string{"{}", `{"format":"midscene-workbench-assets/1","agent":{},"settings":{"workers":1,"video":"all"}}`, `{"format":"midscene-workbench-assets/1","projects":[{"id":"p","name":"cycle","parentID":"p"}],"settings":{"workers":1,"video":"all"}}`, `{"format":"midscene-workbench-assets/1","settings":{"workers":1,"video":"all"}} {}`} {
		if _, err := d.PreviewBackup(source); err == nil {
			t.Fatal("invalid backup accepted")
		}
	}
}
