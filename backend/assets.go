package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Revisions hold editable content only. LoginChange is never persisted here.
type CaseRevision struct {
	At      int64    `json:"at"`
	Version string   `json:"version"`
	Case    TestCase `json:"case"`
}

func (w *Workbench) captureChanges(next *Workspace) {
	if len(w.state.Cases) == 0 {
		return
	}
	present := map[string]TestCase{}
	for _, c := range next.Cases {
		present[c.ID] = c
	}
	var changes []CaseRevision
	deleted := false
	for _, prev := range w.state.Cases {
		c, ok := present[prev.ID]
		if !ok {
			deleted = true
			continue
		}
		if c == prev {
			continue
		}
		// Retain the old fingerprint for matching historical reports, never a credential.
		version := caseVersion(prev)
		c.HasLogin = false
		prev.HasLogin = false
		if caseVersion(c) != caseVersion(prev) {
			changes = append(changes, CaseRevision{time.Now().UnixMilli(), version, prev})
		}
	}
	if deleted || len(changes) > 0 {
		for _, r := range w.state.Versions {
			if _, ok := present[r.Case.ID]; ok {
				changes = append(changes, r)
			}
		}
		next.Versions = changes
	}
}
func (w *Workbench) versions(id string) []CaseRevision {
	s := w.Library()
	out := []CaseRevision{}
	for _, r := range s.Versions {
		if r.Case.ID == id {
			out = append(out, r)
		}
	}
	return out
}

type SharedStep struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Body string `json:"body"`
}

func (w *Workbench) saveShared(row SharedStep) (SharedStep, error) {
	row.Name = strings.TrimSpace(row.Name)
	row.Body = strings.TrimSpace(row.Body)
	if row.Name == "" || row.Body == "" || !slices.Contains([]string{"ai", "script", "ego"}, row.Kind) {
		return row, errors.New("请填写公共步骤名称、类型和内容")
	}
	if strings.Contains(row.Body, "{{step:") {
		return row, errors.New("公共步骤不能嵌套引用")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	next.SharedSteps = slices.Clone(next.SharedSteps)
	pos := -1
	for i, old := range next.SharedSteps {
		if old.ID == row.ID {
			if old.Kind != row.Kind {
				return row, errors.New("已保存的公共步骤不能更换类型")
			}
			pos = i
		} else if old.Kind == row.Kind && strings.EqualFold(old.Name, row.Name) {
			return row, errors.New("同类型公共步骤不能重名")
		}
	}
	if row.ID == "" {
		row.ID = rand.Text()
		next.SharedSteps = append(next.SharedSteps, row)
	} else if pos < 0 {
		return row, errors.New("公共步骤已不存在")
	} else {
		next.SharedSteps[pos] = row
	}
	return row, w.save(next)
}
func (w *Workbench) deleteShared(id string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	for _, c := range next.Cases {
		for _, text := range []string{c.Steps, c.Script, c.EgoScript, c.YAML} {
			if strings.Contains(text, "{{step:"+id+"}}") {
				return fmt.Errorf("用例「%s」仍在引用该步骤，请先移除引用", c.Name)
			}
		}
	}
	next.SharedSteps = slices.DeleteFunc(slices.Clone(next.SharedSteps), func(s SharedStep) bool { return s.ID == id })
	return w.save(next)
}

var stepLine = regexp.MustCompile(`^\s*\{\{step:([A-Za-z0-9_-]+)\}\}\s*$`)
var yamlStepLine = regexp.MustCompile(`^(\s*)-\s+aiAct:\s*"\{\{step:([A-Za-z0-9_-]+)\}\}"\s*$`)

func (s Workspace) expandShared(c TestCase, browser string) (TestCase, error) {
	if c.Mode == "api" {
		return c, nil
	}
	target := &c.Steps
	kind := c.Mode
	if c.Mode == "script" {
		target = &c.Script
		if browser == "ego" {
			target = &c.EgoScript
			kind = "ego"
		}
	}
	if c.Mode == "yaml" {
		target = &c.YAML
		kind = "ai"
	}
	if !strings.Contains(*target, "{{step:") {
		return c, nil
	}
	lines := strings.Split(*target, "\n")
	for i, line := range lines {
		if !strings.Contains(line, "{{step:") {
			continue
		}
		marker := strings.TrimSpace(line)
		if kind != "ai" {
			marker = strings.TrimSpace(strings.TrimPrefix(marker, "//"))
		}
		match := stepLine.FindStringSubmatch(marker)
		if c.Mode == "yaml" {
			match = yamlStepLine.FindStringSubmatch(line)
		}
		if match == nil {
			return c, fmt.Errorf("用例「%s」第 %d 行的公共步骤标记无效，请单独放在一行", c.Name, i+1)
		}
		id := match[len(match)-1]
		j := slices.IndexFunc(s.SharedSteps, func(x SharedStep) bool { return x.ID == id && x.Kind == kind })
		if j < 0 {
			return c, fmt.Errorf("用例「%s」有失效或类型不匹配的公共步骤，请重新插入", c.Name)
		}
		body := s.SharedSteps[j].Body
		if c.Mode == "yaml" {
			var actions []string
			for _, step := range strings.Split(body, "\n") {
				if text := strings.TrimSpace(step); text != "" {
					quoted, _ := json.Marshal(text)
					actions = append(actions, match[1]+"- aiAct: "+string(quoted))
				}
			}
			body = strings.Join(actions, "\n")
		}
		lines[i] = body
	}
	*target = strings.Join(lines, "\n")
	return c, nil
}

var dataMarker = regexp.MustCompile(`\{\{data\.([^{}]+)\}\}`)

type dataRecord map[string]any

func dataRows(raw string) ([]dataRecord, error) {
	if raw == "" {
		return nil, nil
	}
	var rows []dataRecord
	if len(raw) > 512*1024 || json.Unmarshal([]byte(raw), &rows) != nil || len(rows) == 0 {
		return nil, errors.New("请提供不超过 512 KB 的非空 JSON 对象数组")
	}
	for i, row := range rows {
		if len(row) == 0 {
			return nil, fmt.Errorf("第 %d 行数据为空", i+1)
		}
		for k, v := range row {
			if strings.TrimSpace(k) == "" {
				return nil, errors.New("数据列名不能为空")
			}
			switch v.(type) {
			case bool, string, float64:
			default:
				return nil, fmt.Errorf("第 %d 行只能包含文本、数字和布尔值", i+1)
			}
		}
	}
	return rows, nil
}

// Each data row has a durable result identity independent of the file order.
// Browser credentials and permission checks always use the original case ID.
type executionRow struct {
	Case        TestCase
	ID, Version string
}

func dataRowID(id string, values dataRecord, seen map[string]int) string {
	hash := digest(values)[:20]
	seen[hash]++
	id += "~" + hash
	if seen[hash] > 1 {
		id += fmt.Sprintf("-%d", seen[hash])
	}
	return id
}

func (s Workspace) expandRows(cases []TestCase, opts launchOptions) ([]executionRow, error) {
	var out []executionRow
	for _, saved := range cases {
		c, err := s.expandShared(saved, opts.Browser)
		if err != nil {
			return nil, err
		}
		records, err := dataRows(c.Data)
		if err != nil {
			return nil, err
		}
		if len(records) == 0 {
			if opts.ParentID != "" {
				if _, ok := opts.RetryCases[c.ID]; !ok {
					continue
				}
			}
			out = append(out, executionRow{c, c.ID, caseVersion(c)})
			continue
		}
		seen := map[string]int{}
		for i, values := range records {
			id := dataRowID(c.ID, values, seen)
			if opts.ParentID != "" {
				if _, ok := opts.RetryCases[id]; !ok {
					continue
				}
			}
			row := c
			data, _ := json.Marshal(values)
			row.Data = string(data)
			version := caseVersion(row)
			row.Name = fmt.Sprintf("%s · 数据 %d", c.Name, i+1)
			expand := func(src string) string {
				return dataMarker.ReplaceAllStringFunc(src, func(m string) string {
					key := m[len("{{data.") : len(m)-2]
					v, ok := values[key]
					if !ok {
						err = fmt.Errorf("「%s」缺少数据列 %s", row.Name, key)
						return ""
					}
					return fmt.Sprint(v)
				})
			}
			if c.Mode == "ai" {
				row.Steps = expand(c.Steps)
				row.Expected = expand(c.Expected)
			}
			if c.Mode == "yaml" {
				_ = expand(c.YAML)
			} // validate columns; substitute parsed action values in the runner
			if err != nil {
				return nil, err
			}
			out = append(out, executionRow{row, id, version})
		}
	}
	if opts.ParentID != "" && len(out) != len(opts.RetryCases) {
		return nil, errors.New("原失败数据已删除或修改，请检查数据后重新运行用例")
	}
	return out, nil
}
