package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type TaskBoard struct {
	Active      []Run  `json:"active"`
	Used        int    `json:"used"`
	Limit       int    `json:"limit"`
	Connections int64  `json:"connections"`
	Revision    uint64 `json:"revision"`
	Pending     int    `json:"pending"`
}

func (w *Workbench) board() TaskBoard {
	s := w.Library()
	pending := 0
	for _, d := range s.Drafts {
		if d.Status == "pending" {
			pending++
		}
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	b := TaskBoard{Active: []Run{}, Used: w.slots.used, Limit: w.slots.limit, Connections: w.clients.Load(), Revision: w.revision.Load(), Pending: pending}
	for i := len(w.tasks) - 1; i >= 0; i-- {
		b.Active = append(b.Active, w.tasks[i].run.snapshot())
	}
	return b
}
func (w *Workbench) findRun(id string) (Run, error) {
	w.runMu.Lock()
	for _, t := range w.tasks {
		if t.run.ID == id {
			r := t.run.snapshot()
			w.runMu.Unlock()
			return r, nil
		}
	}
	w.runMu.Unlock()
	if filepath.IsLocal(id) && filepath.Base(id) == id && id != "." {
		dir := filepath.Join(w.home, "runs", id)
		file := filepath.Join(dir, "result.json")
		if st, err := os.Lstat(dir); err == nil && st.IsDir() && fileExists(file) {
			b, err := os.ReadFile(file)
			var r Run
			if err == nil && json.Unmarshal(b, &r) == nil && r.ID == id {
				return r, nil
			}
		}
	}
	return Run{}, errors.New("未找到该批次")
}
func (w *Workbench) allRuns() ([]Run, error) {
	active := w.board().Active
	history, err := w.History()
	if err != nil {
		return nil, err
	}
	for _, r := range history {
		if !slices.ContainsFunc(active, func(x Run) bool { return x.ID == r.ID }) {
			active = append(active, r)
		}
	}
	slices.SortStableFunc(active, func(a, b Run) int { return cmp.Compare(b.Started, a.Started) })
	return active, nil
}
func complete(r Run) bool { return r.Status != "running" && r.Status != "stopping" }
func (w *Workbench) retryOptions(r Run, source string) (launchOptions, error) {
	if !complete(r) || r.Smoke {
		return launchOptions{}, errors.New("请选择已结束的用例批次")
	}
	s := w.Library()
	opts := launchOptions{Source: source, Browser: r.Browser, Workers: max(1, r.Workers), ParentID: r.ID}
	for _, result := range r.Cases {
		if result.Status != "failed" {
			continue
		}
		c, ok := s.caseByID(result.ID)
		if !ok {
			return opts, errors.New("失败用例已删除或来自临时文件，无法重跑")
		}
		if agentSource(source) && (c.ProjectID != result.ProjectID || c.Mode != result.Mode) {
			return opts, errors.New("用例所属项目或模式已更改，请重新查询后运行")
		}
		opts.IDs = append(opts.IDs, c.ID)
	}
	if len(opts.IDs) == 0 {
		return opts, errors.New("没有可重跑的失败用例")
	}
	return opts, nil
}

type Finding struct {
	CaseID          string `json:"caseId"`
	Name            string `json:"name"`
	Status          string `json:"status"`
	Failure         string `json:"failure"`
	Advice          string `json:"advice"`
	Change          string `json:"change"`
	PreviousID      string `json:"previousId"`
	PreviousStatus  string `json:"previousStatus"`
	LastPassedID    string `json:"lastPassedId"`
	LastPassedAt    int64  `json:"lastPassedAt"`
	Duration        int64  `json:"duration"`
	Delta           int64  `json:"delta"`
	Version         string `json:"version"`
	PreviousVersion string `json:"previousVersion"`
	Changed         bool   `json:"changed"`
}

func classify(c CaseResult, batchError string) (string, string) {
	if c.Status != "failed" {
		return "", ""
	}
	msg := strings.ToLower(c.Error + " " + batchError)
	matches := func(words ...string) bool {
		for _, word := range words {
			if strings.Contains(msg, word) {
				return true
			}
		}
		return false
	}
	switch {
	case matches("planning cycle limit", "规划上限", "replanningcyclelimit"):
		return "规划上限", "把当前步骤拆成独立动作，检查页面是否反复回到同一状态。"
	case matches("登录", "钥匙串", "login"):
		return "登录", "检查登录页、账号配置和同源跳转，避免重复提交。"
	case matches("页面加载", "页面返回 http", "net::err_", "page.goto", "navigation failed"):
		return "页面加载", "检查目标地址、网络和响应状态。"
	case matches("模型", "api key", "401", "403", "429", "model ", "openai"):
		return "模型", "检查模型能力、接口授权和可用额度。"
	case matches("断言", "expect(", "expected:", "assert", "tobevisible", "tohave"):
		return "断言", "对照最后一个验证步骤和页面状态，检查预期是否仍然成立。"
	case matches("定位", "locator", "locate", "element not found", "strict mode", "找不到元素"):
		return "定位", "核对元素名称、选择器和可见时机。"
	case matches("超时", "timeout", "timed out"):
		return "超时", "查看最后完成的步骤，排查等待条件和页面响应。"
	case matches("syntaxerror", "typeerror", "referenceerror", "脚本", "javascript") || c.Mode == "script":
		return "脚本", "检查脚本语法、所选浏览器和 API 调用。"
	default:
		return "未知", "在桌面端检查执行日志和对应回放。"
	}
}
func analyze(target Run, history []Run, baseID string) []Finding {
	results := make([]Finding, 0, len(target.Cases))
	for _, c := range target.Cases {
		f := Finding{CaseID: c.ID, Name: c.Name, Status: c.Status, Duration: c.Duration, Version: c.Version, Change: "首次执行"}
		f.Failure, f.Advice = classify(c, target.Error)
		if baseID != "" {
			f.Change = "无可比记录"
		}
		for _, old := range history {
			if old.ID == target.ID || old.Browser != target.Browser || old.Smoke != target.Smoke || !complete(old) {
				continue
			}
			before := old.Started < target.Started
			if !before && old.ID != baseID {
				continue
			}
			for _, x := range old.Cases {
				if x.ID != c.ID || x.Mode != c.Mode || (x.Status != "passed" && x.Status != "failed") {
					continue
				}
				if before && f.LastPassedID == "" && x.Status == "passed" {
					f.LastPassedID = old.ID
					f.LastPassedAt = old.Started
				}
				if f.PreviousID != "" || baseID != "" && old.ID != baseID {
					continue
				}
				f.PreviousID = old.ID
				f.PreviousStatus = x.Status
				f.PreviousVersion = x.Version
				f.Delta = c.Duration - x.Duration
				f.Changed = c.Version != "" && x.Version != "" && c.Version != x.Version
				switch {
				case c.Status == "failed" && x.Status == "passed":
					f.Change = "新增失败"
				case c.Status == "failed":
					f.Change = "持续失败"
				case c.Status == "passed" && x.Status == "failed":
					f.Change = "恢复通过"
				case c.Status == "passed":
					f.Change = "持续通过"
				}
			}
			if f.PreviousID != "" && f.LastPassedID != "" {
				break
			}
		}
		if c.Status != "failed" && c.Status != "passed" {
			f.Change = "未完成"
		}
		results = append(results, f)
	}
	return results
}
func (w *Workbench) diagnose(id, baseID string, agent bool) ([]Finding, error) {
	target, err := w.findRun(id)
	if err != nil {
		return nil, err
	}
	history, err := w.History()
	if err != nil {
		return nil, err
	}
	if agent {
		s := w.Library()
		if !s.canRead(target) {
			return nil, denied("批次项目授权")
		}
		history = slices.DeleteFunc(history, func(r Run) bool { return !s.canRead(r) })
	}
	if baseID != "" && (id == baseID || !slices.ContainsFunc(history, func(r Run) bool { return r.ID == baseID })) {
		return nil, errors.New("请指定另一条可访问的历史批次作为基准")
	}
	return analyze(target, history, baseID), nil
}
