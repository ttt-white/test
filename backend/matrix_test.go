package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func matrixFixture(t *testing.T, w *Workbench, site string) Suite {
	t.Helper()
	c, err := w.SaveCase(TestCase{Name: "订单筛选", Mode: "script", URL: site, Data: `[{"key":"007"},{"key":"008"}]`, Script: `await page.getByLabel('筛选').fill(data.key)
 await expect(page.getByLabel('筛选')).toHaveValue(data.key)
 const {width,dark}=await page.evaluate(()=>({width:innerWidth,dark:matchMedia('(prefers-color-scheme: dark)').matches}))
 if (data.key==='008' && width===390 && dark) throw Error('指定失败组合')`})
	if err != nil {
		t.Fatal(err)
	}
	s := Suite{Name: "跨设备", Browser: "headless", Workers: 3, CaseIDs: []string{c.ID}}
	for _, size := range [][2]int{{1920, 1080}, {390, 844}} {
		for _, color := range []string{"light", "dark"} {
			s.Profiles = append(s.Profiles, RunProfile{"chromium", size[0], size[1], color})
		}
	}
	s, err = w.saveSuite(s)
	if err != nil {
		t.Fatal(err)
	}
	return s
}
func TestMatrixIdentityAndRetry(t *testing.T) {
	w := newTestApp(t)
	s := matrixFixture(t, w, "https://example.com")
	p, err := w.preview(LaunchRequest{SuiteID: s.ID})
	if err != nil || len(p.Cases) != 8 {
		t.Fatal(err, p)
	}
	seen := map[string]bool{}
	r := Run{ID: "old", SuiteID: s.ID, Status: "failed", Browser: s.Browser}
	for _, c := range p.Cases {
		if c.Profile == nil || c.BaseID != s.CaseIDs[0] || seen[c.ID] {
			t.Fatal(c)
		}
		seen[c.ID] = true
		r.Cases = append(r.Cases, CaseResult{ID: c.ID, BaseID: c.BaseID, Status: "failed", Profile: c.Profile, Mode: "script", Origin: c.Source, Version: c.Version})
	}
	s.Profiles = nil
	if _, err = w.saveSuite(s); err != nil {
		t.Fatal(err)
	}
	opts, err := w.retrySelection(r, "desktop", []string{p.Cases[7].ID})
	if err != nil {
		t.Fatal(err)
	}
	plan, err := w.prepareLaunch(w.Library(), &opts)
	if err != nil || len(plan.cases) != 1 || plan.preview.Cases[0].ID != p.Cases[7].ID || plan.preview.Cases[0].Changed {
		t.Fatal(err, plan.preview)
	}
	regular, err := w.preview(LaunchRequest{SuiteID: s.ID})
	if err != nil || len(regular.Cases) != 2 || regular.Cases[0].Profile != nil || regular.PreviewKey == p.PreviewKey {
		t.Fatal(err, regular)
	}
	for _, bad := range [][]RunProfile{{*p.Cases[0].Profile, *p.Cases[0].Profile}, {{"ie", 320, 480, "dark"}}, {{"webkit", 10, 844, "dark"}}} {
		s.Profiles = bad
		if _, err = w.saveSuite(s); err == nil {
			t.Fatal(bad)
		}
	}
}
func TestMatrixLocalEngines(t *testing.T) {
	if os.Getenv("WORKBENCH_MATRIX") != "1" {
		t.Skip("set WORKBENCH_MATRIX=1 for installed local engines")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<label>筛选<input></label>`)
	}))
	defer server.Close()
	w := newTestApp(t)
	w.state.Video = "off"
	s := matrixFixture(t, w, server.URL)
	s.Profiles = append(s.Profiles, RunProfile{"firefox", 1024, 768, "dark"}, RunProfile{"webkit", 768, 1024, "light"})
	s, err := w.saveSuite(s)
	if err != nil {
		t.Fatal(err)
	}
	task, err := w.launchWith(launchOptions{SuiteID: s.ID, Source: "desktop"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	<-task.done
	if len(task.run.Cases) != 12 {
		t.Fatal(task.run)
	}
	failed := ""
	for _, c := range task.run.Cases {
		if c.Snapshot == nil || c.Snapshot.RunProfile != *c.Profile || c.Snapshot.Scale != 1 || c.Snapshot.Version == "" {
			t.Errorf("snapshot %+v %s %s %s", c.Snapshot, c.Name, c.Error, task.run.Error)
		}
		if c.Status != "passed" {
			if failed != "" || c.ID != task.run.Cases[9].ID || c.Status != "failed" {
				t.Errorf("unexpected case %s %s %s", c.Name, c.Status, c.Error)
			}
			failed = c.ID
		}
	}
	if failed == "" || t.Failed() {
		t.Fatal("expected one dark mobile failure")
	}
	o, err := w.retrySelection(task.run, "desktop", []string{failed})
	if err != nil {
		t.Fatal(err)
	}
	retry, err := w.launchWith(o, nil)
	if err != nil {
		t.Fatal(err)
	}
	<-retry.done
	if len(retry.run.Cases) != 1 || retry.run.Cases[0].ID != failed || retry.run.Cases[0].Snapshot == nil || retry.run.Cases[0].Status != "failed" {
		t.Fatal(retry.run)
	}
}
