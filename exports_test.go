package main

import (
	"encoding/json"
	"encoding/xml"
	"strings"
	"testing"
)

func TestExportReports(t *testing.T) {
	r := Run{ID: "private-batch", Browser: "headless", Started: 1234567, Status: "failed", Duration: 3204, SuiteName: "private-suite", Model: "private-model", EnvironmentName: "private-env", Replay: true, Error: "private-batch-error", Cases: []CaseResult{
		{Name: "private-name <script> &", ID: "private-id", Mode: "script", Origin: "https://private-site.local", Status: "failed", Duration: 2150, FailureKind: "断言", Video: "mp4", Screenshot: true, Error: "private-error <script>", Steps: []Step{{Text: "private-step", Error: "private-step-error", Status: "failed"}}},
		{Name: "pass", Status: "passed", Duration: 10}, {Name: "stopped", Status: "canceled"},
	}}
	data, ext, err := reportBytes(r, "summary")
	var summary struct {
		Total    int            `json:"总数"`
		Counts   map[string]int `json:"结果"`
		Failures map[string]int `json:"失败分类"`
	}
	if err != nil || ext != "json" || json.Unmarshal(data, &summary) != nil || strings.Contains(string(data), "private") || summary.Total != 3 || summary.Counts["失败"] != 1 || summary.Counts["通过"] != 1 || summary.Counts["未完成"] != 1 || summary.Failures["断言"] != 1 {
		t.Fatalf("bad summary: %s %v", data, err)
	}
	data, ext, err = reportBytes(r, "html")
	html := string(data)
	if err != nil || ext != "html" || !strings.Contains(html, "private-step") || !strings.Contains(html, "&lt;script&gt;") || strings.Contains(html, "<script>") || strings.Contains(html, "midscene.html") || strings.Contains(html, "<video") || strings.Contains(html, "<img") {
		t.Fatalf("bad html: %s %v", data, err)
	}
	if !r.Replay || !r.Cases[0].Screenshot || r.Cases[0].Video != "mp4" {
		t.Fatal("export altered original report")
	}
	data, ext, err = reportBytes(r, "junit")
	var suite junitSuite
	if err != nil || ext != "xml" || xml.Unmarshal(data, &suite) != nil || suite.Total != 3 || suite.Failures != 1 || suite.Skipped != 1 || suite.Duration != "3.204" || len(suite.Cases) != 3 || suite.Cases[0].Duration != "2.150" || suite.Cases[0].Failure == nil || suite.Cases[0].Failure.Message != r.Cases[0].Error || suite.Cases[2].Skipped == nil {
		t.Fatalf("bad JUnit: %s %v", data, err)
	}
	r.Cases = nil
	data, _, err = reportBytes(r, "junit")
	if err != nil || !strings.Contains(string(data), `failures="1"`) || !strings.Contains(string(data), "private-batch-error") {
		t.Fatal("batch errors lost", string(data), err)
	}
	if _, _, err = reportBytes(r, "other"); err == nil {
		t.Fatal("unknown format")
	}
	r.Status = "running"
	if _, _, err = reportBytes(r, "summary"); err == nil {
		t.Fatal("live batch exported")
	}
}

func TestFailureEvidenceInHTML(t *testing.T) {
	c := CaseResult{Name: "业务状态", Status: "failed", Error: "expected 200, got 403", FailedStep: 2, Steps: []Step{{Text: "打开页面", Status: "passed"}, {Text: "验证标题", Status: "failed", Error: "expected 200, got 403"}, {Text: "保存截图", Status: "passed"}}}
	r := Run{Status: "failed", Cases: []CaseResult{c}}
	data, _, err := reportBytes(r, "html")
	if err != nil || strings.Count(string(data), c.Error) != 1 || !strings.Contains(string(data), "失败位置 · 第 2 步") || strings.Contains(string(data), "失败位置 · 第 3 步") {
		t.Fatal("ambiguous failure in HTML", err, string(data))
	}
	r.Cases[0].FailedStep = 3
	r.Cases[0].Error = "legacy error"
	data, _, err = reportBytes(r, "html")
	if err != nil || !strings.Contains(string(data), "定位信息不足") || !strings.Contains(string(data), "legacy error") {
		t.Fatal("legacy failure lost", err, string(data))
	}
}
