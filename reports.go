package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

func statusName(status string) string {
	switch status {
	case "passed":
		return "通过"
	case "failed":
		return "失败"
	case "canceled":
		return "已停止"
	case "interrupted":
		return "已中断"
	case "running":
		return "运行中"
	default:
		return "等待中"
	}
}
func shotName(index int) string { return fmt.Sprintf("case-%d.png", index) }
func fileExists(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular()
}
func collectReplay(dir string) bool {
	root := filepath.Join(dir, "midscene", "report")
	entries, _ := os.ReadDir(root)
	for _, f := range entries {
		if f.Type().IsRegular() && strings.HasSuffix(f.Name(), ".html") && strings.Contains(f.Name(), "merged") {
			return os.Rename(filepath.Join(root, f.Name()), filepath.Join(dir, "midscene.html")) == nil
		}
	}
	return false
}
func (w *Workbench) History() ([]Run, error) {
	root := filepath.Join(w.home, "runs")
	dirs, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	runs := []Run{}
	for _, dir := range dirs {
		if !dir.IsDir() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, dir.Name(), "result.json"))
		if err != nil {
			continue
		}
		var r Run
		if json.Unmarshal(data, &r) == nil && r.ID == dir.Name() {
			runs = append(runs, r)
		}
	}
	slices.SortFunc(runs, func(a, b Run) int { return cmp.Compare(b.Started, a.Started) })
	return runs, nil
}
func (w *Workbench) artifact(id, kind string, index int) (string, error) {
	if !filepath.IsLocal(id) || filepath.Base(id) != id || id == "." {
		return "", errors.New("无效的运行记录")
	}
	dir := filepath.Join(w.home, "runs", id)
	f, err := os.Lstat(dir)
	if err != nil || !f.IsDir() {
		return "", errors.New("运行目录不存在")
	}
	var name string
	switch kind {
	case "report":
		name = "index.html"
	case "replay":
		name = "midscene.html"
	case "video":
		name = videoName(index, "mp4")
		if !fileExists(filepath.Join(dir, name)) {
			name = videoName(index, "webm")
		}
	case "screenshot":
		name = shotName(index)
	default:
		return "", errors.New("不支持的报告类型")
	}
	path := filepath.Join(dir, name)
	if !fileExists(path) {
		return "", errors.New("文件不存在，请检查是否已被清理")
	}
	return path, nil
}

var report = template.Must(template.New("report").Funcs(template.FuncMap{
	"status": statusName, "time": func(ms int64) string { return time.UnixMilli(ms).Format("2006-01-02 15:04:05") },
	"seconds": func(ms int64) string { return fmt.Sprintf("%.2f 秒", float64(ms)/1000) }, "shot": shotName, "video": videoName,
}).Parse(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Midscene · 测试报告</title>
<style>body{font:15px/1.65 system-ui,sans-serif;background:#f6f7fa;color:#192031;max-width:880px;margin:48px auto;padding:0 18px;overflow-wrap:anywhere}article{background:white;border:1px solid #e0e4ee;padding:18px 26px;border-radius:16px;margin:18px 0}h2{margin:0;font-size:18px}a{color:#5444db}time,small{font-size:13px;color:#707589}p{margin:6px 0}.passed{color:#058558}.failed{color:#b52f44}img{max-width:100%;border:1px solid #eee;border-radius:9px}summary{cursor:pointer;margin:12px 0}</style>
<main><small>MIDSCENE　/　{{time .Started}}</small><h1>{{if .Smoke}}浏览器自检{{else}}浏览器自动化测试{{end}} · <span class="{{.Status}}">{{status .Status}}</span></h1>
<p>{{if .Model}}{{.Model}}{{else}}无模型调用{{end}}　/　{{if eq .Browser "ego"}}ego lite{{else if .Headless}}无头 1920 × 1080{{else}}可视化窗口{{end}}　/　{{seconds .Duration}}{{if gt .Workers 1}}　/　并行 {{.Workers}} 条{{end}}</p>
{{if .Replay}}<a href="midscene.html">打开 Midscene 详细回放 →</a>{{end}}
{{if .Error}}<p class="failed">{{.Error}}</p>{{end}}
{{range $i,$case:=.Cases}}<article><h2>{{.Name}} {{if eq .Mode "script"}}· {{if eq $.Browser "ego"}}ego lite{{else}}Playwright{{end}} 脚本{{else if eq .Mode "yaml"}}· YAML{{end}}　<span class="{{.Status}}">{{status .Status}}</span>　<small>{{seconds .Duration}}</small></h2>
{{range .Steps}}<p><time>{{time .At}}</time>　{{.Text}}</p>{{end}}{{if .Error}}<p class="failed">{{.Error}}</p>{{end}}
{{if .Video}}<details><summary>连续录屏</summary><video controls playsinline preload="metadata" style="width:100%" src="{{video $i .Video}}"></video></details>{{end}}
{{if .Screenshot}}<details><summary>页面截图</summary><a href="{{shot $i}}"><img src="{{shot $i}}" alt="{{.Name}} 页面截图"></a></details>{{end}}</article>{{end}}</main></html>`))

func makeReport(dir string, r Run) error {
	var out bytes.Buffer
	if err := report.Execute(&out, r); err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dir, "index.html"), out.Bytes())
}
