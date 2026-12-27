package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDatasetReviewAndRestore(t *testing.T) {
	w, d := apiDesktop(t)
	first, err := d.SaveDataset(Dataset{Name: " 订单 ", Data: `[{"id":"007","city":"成都"}]`}, SharedReview{})
	if err != nil || first.Name != "订单" || first.ID == "" {
		t.Fatal(first, err)
	}
	step, err := d.SaveSharedStep(SharedStep{Name: "选城市", Kind: "ai", Body: "选择 {{data.city}}"})
	if err != nil {
		t.Fatal(err)
	}
	web, err := d.SaveCase(TestCase{Name: "页面", Mode: "ai", URL: "https://example.invalid", Steps: "{{step:" + step.ID + "}}", Expected: "成功", DatasetID: first.ID, Data: first.Data})
	if err != nil {
		t.Fatal(err)
	}
	c := apiFixture("https://example.invalid/orders/{id}")
	c.DatasetID, c.Data = first.ID, first.Data
	c.API.DataDriven = true
	c.API.Params = []APIParam{{Name: "id", In: "path", Value: "{{data.id}}"}}
	api, err := d.SaveCase(c)
	if err != nil {
		t.Fatal(err)
	}
	suite, err := d.SaveSuite(Suite{Name: "API", Browser: "api", CaseIDs: []string{api.ID}, Workers: 1})
	if err != nil {
		t.Fatal(err)
	}
	if d.DeleteDataset(first.ID) == nil {
		t.Fatal("removed dataset in use")
	}
	old := w.Library()
	update := first
	review := SharedReview{Dataset: &first, CaseIDs: []string{api.ID, web.ID}, SuiteIDs: []string{suite.ID}}
	update.Data = `[{"id":"009"}]`
	if _, err = d.SaveDataset(update, review); err == nil || !strings.Contains(err.Error(), "city") {
		t.Fatal(err)
	}
	update.Data = `[{"city":"杭州"}]`
	if _, err = d.SaveDataset(update, review); err == nil || !strings.Contains(err.Error(), "id") {
		t.Fatal(err)
	}
	if len(w.versions(web.ID)) != 0 || w.Library().Cases[0].Data != first.Data {
		t.Fatal("partial write")
	}
	update.Data = `[{"city":"上海","id":"008"},{"id":"007","city":"成都"}]`
	if _, err = d.SaveDataset(update, SharedReview{Dataset: &first, CaseIDs: review.CaseIDs}); err == nil {
		t.Fatal("stale references")
	}
	if _, err = d.SaveDataset(update, review); err != nil {
		t.Fatal(err)
	}
	if _, err = d.SaveDataset(first, review); err == nil {
		t.Fatal("stale asset")
	}
	if _, err = d.SaveCase(api); err == nil {
		t.Fatal("stale linked case")
	}
	if old.Cases[0].Data != first.Data || old.Datasets[0] != first {
		t.Fatal("mutated old snapshot")
	}
	for _, row := range []TestCase{web, api} {
		latest, _ := w.Library().caseByID(row.ID)
		versions := w.versions(row.ID)
		if latest.Data != update.Data || len(versions) != 1 || versions[0].Case.Data != first.Data {
			t.Fatal(latest, versions)
		}
		if w.Library().validateBase(row, caseVersion(row)) == nil {
			t.Fatal("outdated draft accepted")
		}
	}
	rows, err := w.Library().expandRows(w.Library().Cases[:2], launchOptions{})
	if err != nil || len(rows) != 4 || rows[0].Case.API.Params[0].Value != "008" || rows[2].Case.Steps != "选择 上海" {
		t.Fatal(rows, err)
	}
	edited := step
	edited.Body = "输入 {{data.missing}}"
	if _, err = d.UpdateSharedStep(edited, SharedReview{Step: &step, CaseIDs: []string{web.ID}}); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatal(err)
	}
	edited.Body = "选择 {{data.id}}"
	if _, err = d.UpdateSharedStep(edited, SharedReview{Step: &step}); err == nil {
		t.Fatal("unseen step users")
	}
	if _, err = d.UpdateSharedStep(edited, SharedReview{Step: &step, CaseIDs: []string{web.ID}}); err != nil {
		t.Fatal(err)
	}
	backup := w.Library().assetBackup()
	b, _ := json.Marshal(backup)
	p, err := d.PreviewBackup(string(b))
	if err != nil || p.Datasets != 1 {
		t.Fatal(p, err)
	}
	if _, err = d.RestoreAssets(string(b), p.PreviewKey, false); err != nil {
		t.Fatal(err)
	}
	next := w.Library()
	if len(next.Datasets) != 2 || next.Datasets[1].ID == first.ID || next.Datasets[1].Name != "订单 (2)" {
		t.Fatal(next.Datasets)
	}
	for _, row := range next.Cases[len(backup.Cases) : len(backup.Cases)+2] {
		if row.DatasetID != next.Datasets[1].ID {
			t.Fatal(row)
		}
	}
	backup.Datasets = nil
	b, _ = json.Marshal(backup)
	if _, err = d.PreviewBackup(string(b)); err == nil {
		t.Fatal("linked local dataset during import")
	}
	for _, row := range next.Cases[:2] {
		row.DatasetID = ""
		if _, err = d.SaveCase(row); err != nil {
			t.Fatal(err)
		}
	}
	if err = d.DeleteDataset(first.ID); err != nil {
		t.Fatal(err)
	}
}
