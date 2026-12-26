package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
)

type Step struct {
	At   int64  `json:"at"`
	Text string `json:"text"`
}
type CaseResult struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	EgoSpace     int    `json:"egoSpace,omitempty"`
	Status       string `json:"status"`
	Started      int64  `json:"started"`
	Duration     int64  `json:"duration"`
	Steps        []Step `json:"steps"`
	Error        string `json:"error"`
	Screenshot   bool   `json:"screenshot"`
	Mode         string `json:"mode"`
	Generated    bool   `json:"generated"`
	Video        string `json:"video"`
	VideoStarted int64  `json:"videoStarted"`
}
type Run struct {
	Browser  string       `json:"browser"`
	Workers  int          `json:"workers"`
	ID       string       `json:"id"`
	Started  int64        `json:"started"`
	Duration int64        `json:"duration"`
	Status   string       `json:"status"`
	Smoke    bool         `json:"smoke"`
	Headless bool         `json:"headless"`
	Model    string       `json:"model"`
	Cases    []CaseResult `json:"cases"`
	Error    string       `json:"error"`
	Report   bool         `json:"report"`
	Replay   bool         `json:"replay"`
}

func (r Run) snapshot() Run {
	r.Cases = slices.Clone(r.Cases)
	for i := range r.Cases {
		r.Cases[i].Steps = slices.Clone(r.Cases[i].Steps)
	}
	return r
}

type task struct {
	run        Run
	cancel     context.CancelFunc
	done       chan struct{}
	dir        string
	cleanupErr error
}

type event struct {
	Index        int    `json:"index"`
	EgoSpace     int    `json:"egoSpace"`
	Type         string `json:"type"`
	Text         string `json:"text"`
	Status       string `json:"status"`
	Duration     int64  `json:"duration"`
	VideoStarted int64  `json:"videoStarted"`
}

func (w *Workbench) Current() *Run {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if w.active == nil {
		return w.last
	}
	r := w.active.run.snapshot()
	return &r
}
func (w *Workbench) Stop() {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if w.active != nil {
		w.active.run.Status = "stopping"
		w.active.cancel()
	}
}
func (w *Workbench) shutdown() {
	w.runMu.Lock()
	w.closing = true
	if w.media != nil {
		_ = w.media.Close()
	}
	t := w.active
	w.runMu.Unlock()
	if t != nil {
		w.Stop()
		<-t.done
	}
}
func (w *Workbench) Start(ids []string, browser string, smoke bool, workers int) (Run, error) {
	t, err := w.launch(ids, browser, smoke, workers, "", nil)
	if err != nil {
		return Run{}, err
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	return t.run.snapshot(), nil
}
func pickCases(library []TestCase, ids []string, smoke bool) ([]TestCase, error) {
	if smoke {
		return []TestCase{{ID: "smoke", Name: "浏览器自检", Mode: "smoke"}}, nil
	}
	if len(ids) == 0 {
		return nil, errors.New("请先选择用例")
	}
	cases := make([]TestCase, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		i := slices.IndexFunc(library, func(c TestCase) bool { return c.ID == id })
		if i < 0 {
			return nil, fmt.Errorf("找不到用例 %s", id)
		}
		c := library[i]
		if err := c.validate(); err != nil {
			return nil, err
		}
		cases = append(cases, c)
	}
	return cases, nil
}
func (w *Workbench) launch(ids []string, browser string, smoke bool, workers int, ref string, logLine func(string)) (*task, error) {
	state := w.Library()
	cases, err := pickCases(state.Cases, ids, smoke)
	if err != nil {
		return nil, err
	}
	if browser != "headed" && browser != "headless" && browser != "ego" {
		return nil, errors.New("请使用可视化、无头或 ego lite 浏览器模式")
	}
	if browser == "ego" && egoBinary() == "" {
		return nil, errors.New("未找到 ego-browser，请安装 ego lite 并启用 CLI 后重试")
	}
	for _, c := range cases {
		if c.Mode == "script" {
			if browser == "ego" && strings.TrimSpace(c.EgoScript) == "" {
				return nil, fmt.Errorf("%s 缺少 ego lite 脚本，请填写后再运行，或切回 Playwright 浏览器", c.Name)
			}
			if browser != "ego" && strings.TrimSpace(c.Script) == "" {
				return nil, fmt.Errorf("%s 缺少 Playwright 脚本，请填写后再运行，或选择 ego lite", c.Name)
			}
		}
	}
	if workers < 1 {
		return nil, errors.New("并发数应为正整数")
	}
	workers = min(workers, len(cases))
	var model connection
	needsModel, err := w.prepareYAML(cases)
	if err != nil {
		return nil, err
	}
	if !smoke && needsModel {
		if ref == "" {
			ref = state.Selected
		}
		model, err = w.resolve(ref)
		if err != nil {
			return nil, err
		}
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if w.closing {
		return nil, errors.New("工作台正在关闭")
	}
	if w.active != nil {
		return nil, errors.New("已有任务正在执行")
	}
	r := Run{Workers: workers, ID: rand.Text(), Status: "running", Started: time.Now().UnixMilli(), Model: model.Name, Headless: browser == "headless", Browser: browser, Smoke: smoke}
	for _, c := range cases {
		r.Cases = append(r.Cases, CaseResult{ID: c.ID, Name: c.Name, Mode: c.Mode, Status: "pending", Steps: []Step{}})
	}
	dir := filepath.Join(w.home, "runs", r.ID)
	if err = os.Mkdir(dir, 0700); err != nil {
		return nil, err
	}
	if err = writeJSON(filepath.Join(dir, "input.json"), cases); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	t := &task{run: r, cancel: cancel, done: make(chan struct{}), dir: dir}
	w.active = t
	go func() {
		err := w.runBatch(ctx, t, cases, model, logLine)
		// Prepare derived files before taking the state lock. The UI can still
		// read the latest progress while the merged report is being indexed.
		replay := collectReplay(t.dir)
		videos := prepareVideos(ctx, t.dir, len(t.run.Cases))
		var recorded replayData
		if replay && ctx.Err() == nil {
			recorded, _ = w.readReplay(ctx, t.run.ID)
		}
		w.runMu.Lock()
		t.run.Replay = replay
		for i := range t.run.Cases {
			t.run.Cases[i].Generated = recorded.script(i) != ""
			t.run.Cases[i].Video = videos[i]
		}
		defer w.runMu.Unlock()
		defer close(t.done)
		defer cancel()
		w.finish(t, err, ctx.Err() != nil)
		w.active = nil
		w.last = &t.run
	}()
	return t, nil
}

func (w *Workbench) runBatch(ctx context.Context, t *task, cases []TestCase, model connection, logLine func(string)) (err error) {
	defer os.Remove(filepath.Join(t.dir, "input.json"))
	var extraEnv []string
	if t.run.Browser == "ego" {
		pool := newEgoPool(t.run.ID, t.run.Workers)
		// The parent releases all owned spaces on partial startup, Stop and worker failure.
		defer func() { t.cleanupErr = pool.finish() }()
		extraEnv, err = pool.create(ctx)
		if err != nil {
			return err
		}
		extraEnv = append(extraEnv, egoRecordingEnv(ctx, t.run.Workers)...)
	}
	logins, err := w.openLoginPipe(cases)
	if err != nil {
		return err
	}
	if logins != nil {
		defer logins.close()
		extraEnv = append(extraEnv, "WB_LOGIN_SOCKET="+logins.path)
	}
	return w.execute(ctx, t, model, extraEnv, logins, logLine)
}

func (w *Workbench) execute(ctx context.Context, t *task, model connection, extraEnv []string, logins *loginPipe, logLine func(string)) error {
	deadline, cancel := context.WithTimeout(ctx, time.Duration(len(t.run.Cases))*210*time.Second+45*time.Second)
	defer cancel()
	cfg := filepath.Join(w.root, "e2e", "playwright.config.ts")
	cli := filepath.Join(w.root, "node_modules", "@playwright", "test", "cli.js")
	if _, err := os.Stat(cli); err != nil {
		return errors.New("找不到 Playwright，请在项目中运行 pnpm install")
	}
	cmd := exec.CommandContext(deadline, nodeBinary(), cli, "test", "--config", cfg)
	cmd.Dir = w.root
	useSDK := slices.ContainsFunc(t.run.Cases, func(c CaseResult) bool { return c.Mode == "ai" || c.Mode == "yaml" })
	cmd.Env = append(model.env(), "WB_DIR="+t.dir, fmt.Sprintf("WB_WORKERS=%d", t.run.Workers), fmt.Sprintf("WB_AI=%t", useSDK), fmt.Sprintf("WB_HEADLESS=%t", t.run.Headless), fmt.Sprintf("WB_SMOKE=%t", t.run.Smoke), "MIDSCENE_RUN_DIR="+filepath.Join(t.dir, "midscene"))
	cmd.Env = append(cmd.Env, extraEnv...)
	// Forward only the explicitly supported planning override. Provider settings
	// and debug flags remain isolated, and non-model batches do not need it.
	if value, ok := os.LookupEnv("MIDSCENE_REPLANNING_CYCLE_LIMIT"); ok && model.Name != "" {
		cmd.Env = append(cmd.Env, "MIDSCENE_REPLANNING_CYCLE_LIMIT="+value)
	}
	// The reporter has its own pipe. Do not forward SDK diagnostics or arbitrary
	// browser output to persisted history, the WebView or the CLI.
	reader, writer, err := os.Pipe()
	if err != nil {
		return err
	}
	defer reader.Close()
	cmd.ExtraFiles = []*os.File{writer}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	// Give Playwright a chance to close its contexts and finish recordings.
	// Interrupting the worker and browser simultaneously can tear down the
	// transport before Chromium finishes exiting.
	cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
	if err := cmd.Start(); err != nil {
		writer.Close()
		return errors.New("无法启动 Node.js，请检查本机安装与项目路径")
	}
	writer.Close()
	exited := make(chan struct{})
	go func() {
		select {
		case <-deadline.Done():
		case <-exited:
			return
		}
		select {
		case <-exited:
			return
		case <-time.After(8 * time.Second):
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
	}()
	lines := bufio.NewScanner(reader)
	lines.Buffer(make([]byte, 4096), 1<<20)
	for lines.Scan() {
		var e event
		if json.Unmarshal(lines.Bytes(), &e) != nil {
			continue
		}
		if model.Key != "" {
			e.Text = strings.ReplaceAll(e.Text, model.Key, "[已隐藏]")
		}
		e.Text = logins.redact(e.Index, e.Text)
		w.runMu.Lock()
		msg := t.apply(e)
		w.runMu.Unlock()
		if msg != "" && logLine != nil {
			logLine(msg)
		}
	}
	if lines.Err() != nil {
		cancel()
	}
	err = cmd.Wait()
	close(exited)
	if errors.Is(deadline.Err(), context.DeadlineExceeded) {
		return errors.New("测试进程超时，已终止")
	}
	if err != nil {
		return errors.New("Playwright 进程异常退出，请检查浏览器和项目依赖")
	}
	return nil
}

func (t *task) apply(e event) string {
	if e.Type == "error" {
		// Playwright can emit a second "No tests found" after a configuration
		// error during discovery. Keep the original diagnostic in the report.
		if t.run.Error == "" {
			t.run.Error = e.Text
		} else if strings.Contains(e.Text, "No tests found") || t.run.Error == e.Text {
			return ""
		}
		return e.Text
	}
	if e.Index < 0 || e.Index >= len(t.run.Cases) {
		return ""
	}
	r := &t.run.Cases[e.Index]
	now := time.Now().UnixMilli()
	switch e.Type {
	case "begin":
		r.Status = "running"
		r.Started = now
		r.EgoSpace = e.EgoSpace
		e.Text = "开始执行"
	case "step":
		r.Steps = append(r.Steps, Step{At: now, Text: e.Text})
	case "end":
		r.Duration = e.Duration
		r.VideoStarted = e.VideoStarted
		r.Status = e.Status
		r.Error = e.Text
		r.Screenshot = fileExists(filepath.Join(t.dir, shotName(e.Index)))
		e.Text = statusName(r.Status) + " " + e.Text
	default:
		return ""
	}
	return fmt.Sprintf("[%s] %s", r.Name, strings.TrimSpace(e.Text))
}
func (w *Workbench) finish(t *task, err error, canceled bool) {
	r := &t.run
	r.Duration = time.Now().UnixMilli() - r.Started
	r.Status = "passed"
	failed := false
	for i := range r.Cases {
		c := &r.Cases[i]
		c.Screenshot = fileExists(filepath.Join(t.dir, shotName(i)))
		if c.Status == "running" || c.Status == "pending" || c.Status == "canceled" {
			if c.Started > 0 {
				c.Duration = time.Now().UnixMilli() - c.Started
			}
			if canceled {
				c.Status = "canceled"
				c.Error = ""
			} else {
				c.Status = "failed"
				c.Error = "测试未正常完成"
			}
		} else if c.Status == "failed" {
			failed = true
		}
		if c.Status != "passed" {
			r.Status = "failed"
		}
	}
	if canceled {
		r.Status = "canceled"
		r.Error = ""
	} else if r.Error != "" || err != nil {
		r.Status = "failed"
		if !failed && r.Error == "" {
			r.Error = err.Error()
		}
	}
	if t.cleanupErr != nil {
		if !canceled {
			r.Status = "failed"
		}
		r.Error = strings.TrimSpace(r.Error + " " + t.cleanupErr.Error())
	}
	if err := makeReport(t.dir, *r); err != nil {
		r.Error += " 无法生成 HTML 报告"
	} else {
		r.Report = true
	}
	if err := writeJSON(filepath.Join(t.dir, "result.json"), r); err != nil {
		r.Error += " 运行记录保存失败"
	}
}
