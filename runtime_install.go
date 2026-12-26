package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type RuntimeInstall struct {
	ID        string `json:"id"`
	Component string `json:"component"`
	Status    string `json:"status"`
	Stage     string `json:"stage"`
	Progress  int    `json:"progress"`
	Error     string `json:"error"`
}
type runtimeInstaller struct {
	mu      sync.Mutex
	job     RuntimeInstall
	cancel  context.CancelFunc
	done    chan struct{}
	closing bool
}

func (w *Workbench) installStatus(id string) (RuntimeInstall, error) {
	i := &w.installer
	i.mu.Lock()
	defer i.mu.Unlock()
	if id != "" && id != i.job.ID {
		return RuntimeInstall{}, errors.New("安装任务已过期，请重新检测")
	}
	return i.job, nil
}
func (w *Workbench) cancelInstall(id string) error {
	i := &w.installer
	i.mu.Lock()
	defer i.mu.Unlock()
	if id == "" || id != i.job.ID {
		return errors.New("未找到安装任务")
	}
	if i.cancel != nil {
		i.cancel()
	}
	return nil
}
func (i *runtimeInstaller) close() {
	i.mu.Lock()
	i.closing = true
	done := i.done
	if i.cancel != nil {
		i.cancel()
	}
	i.mu.Unlock()
	if done != nil {
		<-done
	}
}
func (w *Workbench) installRuntime(component string) (RuntimeInstall, error) {
	if !slices.Contains([]string{"all", "playwright", "base", "midscene", "chromium", "chromium-headless-shell", "ffmpeg"}, component) {
		return RuntimeInstall{}, errors.New("不支持的运行组件")
	}
	if !w.external() && !slices.Contains([]string{"chromium", "chromium-headless-shell", "ffmpeg"}, component) {
		return RuntimeInstall{}, errors.New("开发环境请在项目中使用 pnpm install --frozen-lockfile")
	}
	i := &w.installer
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.cancel != nil || i.closing {
		return RuntimeInstall{}, errRuntimeBusy
	}
	lease, err := w.runtimeLease(true)
	if err != nil {
		return RuntimeInstall{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	i.cancel = cancel
	i.done = make(chan struct{})
	i.job = RuntimeInstall{ID: rand.Text(), Component: component, Status: "running", Stage: "正在识别本机组件"}
	go func() {
		err := w.runInstall(ctx, component)
		i.mu.Lock()
		defer i.mu.Unlock()
		defer close(i.done)
		defer lease.Close()
		defer cancel()
		i.cancel = nil
		switch {
		case err == nil:
			i.job.Status = "done"
			i.job.Stage = "已安装并验证"
			i.job.Progress = 100
		case errors.Is(ctx.Err(), context.Canceled):
			i.job.Status = "canceled"
			i.job.Stage = "已取消，已完成的组件仍可用"
		default:
			i.job.Status = "failed"
			i.job.Stage = "安装未完成"
			i.job.Error = installError(err)
		}
	}()
	return i.job, nil
}
func (i *runtimeInstaller) update(stage string, percent int) {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.job.Stage = stage
	i.job.Progress = max(i.job.Progress, min(99, percent))
}
func installError(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "安装超时，请检查网络后重试"
	}
	if errors.Is(err, syscall.ENOSPC) {
		return "磁盘空间不足，请清理后重试"
	}
	if errors.Is(err, os.ErrPermission) {
		return "没有写入权限，请改用当前用户有权限的 npm 全局目录"
	}
	if errors.Is(err, errRuntime) {
		return err.Error()
	}
	if errors.Is(err, errNewerPlaywright) {
		return err.Error()
	}
	return "下载或校验失败，请检查网络、代理和 npm 配置后重试"
}

var errNewerPlaywright = errors.New("更高版本的 Playwright 自检失败。请手动修复，不会自动降级")
var downloadPercent = regexp.MustCompile(`([0-9]{1,3})%`)

// Never surface raw npm output (proxies and registry URLs can contain secrets).
type installOutput struct {
	err      error
	progress func(int)
}

func (out *installOutput) Write(data []byte) (int, error) {
	line := strings.ToLower(string(data))
	switch {
	case strings.Contains(line, "enospc"), strings.Contains(line, "no space left"):
		out.err = syscall.ENOSPC
	case strings.Contains(line, "eacces"), strings.Contains(line, "eperm"), strings.Contains(line, "permission denied"):
		out.err = os.ErrPermission
	}
	for _, m := range downloadPercent.FindAllStringSubmatch(line, -1) {
		v, _ := strconv.Atoi(m[1])
		out.progress(min(v, 100))
	}
	return len(data), nil
}
func installCommand(ctx context.Context, p runtimePaths, dir string, progress func(int), program string, args ...string) error {
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.Dir = dir
	cmd.Env = append(toolsEnv(p.node), "npm_config_fetch_retries=2", "npm_config_fetch_timeout=60000")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.WaitDelay = 3 * time.Second
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	out := &installOutput{progress: progress}
	cmd.Stdout = out
	cmd.Stderr = out
	err := cmd.Run()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil && out.err != nil {
		return out.err
	}
	return err
}
func (w *Workbench) installLocal(ctx context.Context, p runtimePaths, id string, progress func(int)) error {
	dir := w.runtimeDir(id)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	next, err := os.MkdirTemp(dir, "install-")
	if err != nil {
		return err
	}
	active := false
	defer func() {
		if !active {
			_ = os.RemoveAll(next)
		}
	}()
	for _, name := range []string{"package.json", "package-lock.json"} {
		data, err := os.ReadFile(filepath.Join(w.root, "runtime", id, name))
		if err != nil {
			return err
		}
		if err = os.WriteFile(filepath.Join(next, name), data, 0600); err != nil {
			return err
		}
	}
	progress(10)
	if err = installCommand(ctx, p, next, progress, p.npm, "ci", "--ignore-scripts", "--legacy-peer-deps", "--no-audit", "--no-fund"); err != nil {
		return err
	}
	progress(85)
	if !componentMatches(next, id) {
		return errors.New("组件版本不匹配")
	}
	if id == "base" {
		p.base = next
		p.sdk = ""
		p.playwright = ""
	} else {
		p.sdk = next
		p.base = ""
		if !fileExists(p.cli()) || compareVersions(packageVersion(p.playwright), verified.Playwright) < 0 {
			p.playwright = ""
		}
	}
	if _, err = w.probe(ctx, p, id); err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	// Only commit the pointer after a successful clean install and import check.
	previous := w.activeDir(id)
	if err = writeAtomic(filepath.Join(dir, "active"), []byte(filepath.Base(next))); err != nil {
		return err
	}
	active = true
	if previous != "" && previous != next {
		_ = os.RemoveAll(previous)
	}
	return nil
}
func (w *Workbench) runInstall(ctx context.Context, component string) error {
	node, v, _ := w.selectNode(ctx)
	if compareVersions(v, strconv.Itoa(verified.Node)) < 0 {
		return missing("Node.js 24+ 和 npm")
	}
	p := w.paths(node)
	p.locateNPM(ctx, w.home)
	if p.npm == "" || p.playwright == "" {
		return missing("npm")
	}
	items := []string{component}
	if component == "all" {
		items = []string{"playwright", "base", "midscene", "chromium", "chromium-headless-shell", "ffmpeg"}
	}
	labels := map[string]string{"base": "YAML 基础组件", "midscene": "Midscene " + verified.Midscene, "playwright": "全局 Playwright " + verified.Playwright, "chromium": "Chromium", "chromium-headless-shell": "Chromium Headless Shell", "ffmpeg": "Playwright FFmpeg"}
	for index, id := range items {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		label := fmt.Sprintf("%d/%d · %s", index+1, len(items), labels[id])
		progress := func(n int) { w.installer.update(label, (index*100+n)/len(items)) }
		progress(0)
		p.base = ""
		p.sdk = ""
		switch id {
		case "playwright":
			cmp := compareVersions(packageVersion(p.playwright), verified.Playwright)
			if cmp >= 0 && (cmp > 0 || component == "all") {
				if _, err := w.probe(ctx, p, "playwright"); err == nil {
					continue
				}
				if cmp > 0 {
					return errNewerPlaywright
				}
			}
			progress(10)
			if err := installCommand(ctx, p, w.home, progress, p.npm, "install", "-g", "playwright@"+verified.Playwright, "--ignore-scripts", "--no-audit", "--no-fund"); err != nil {
				return err
			}
			p.locateNPM(ctx, w.home)
			progress(85)
			if packageVersion(p.playwright) != verified.Playwright {
				return missing("全局 Playwright")
			}
			if _, err := w.probe(ctx, p, "playwright"); err != nil {
				return err
			}
		case "base", "midscene":
			if component == "all" && componentMatches(w.activeDir(id), id) {
				probe := p
				if id == "base" {
					probe.base = w.activeDir(id)
					probe.playwright = ""
				} else {
					probe.sdk = w.activeDir(id)
				}
				if _, err := w.probe(ctx, probe, id); err == nil {
					continue
				}
			}
			if err := w.installLocal(ctx, p, id, progress); err != nil {
				return err
			}
		default:
			if compareVersions(packageVersion(p.playwright), verified.Playwright) < 0 {
				return missing("Playwright " + verified.Playwright)
			}
			browsers, err := w.probe(ctx, p, "playwright")
			if err != nil {
				return missing("兼容的 Playwright")
			}
			if browsers[id].Ready && component == "all" {
				continue
			}
			args := []string{p.cli(), "install"}
			switch id {
			case "chromium":
				args = append(args, "--no-shell", "chromium")
			case "chromium-headless-shell":
				args = append(args, "--only-shell", "chromium")
			case "ffmpeg":
				args = append(args, "ffmpeg")
			}
			if err = installCommand(ctx, p, w.home, progress, p.node, args...); err != nil {
				return err
			}
			browsers, err = w.probe(ctx, p, "playwright")
			if err != nil || !browsers[id].Ready {
				return missing(labels[id])
			}
		}
	}
	return nil
}
