package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

//go:embed runtime/manifest.json
var runtimeManifest []byte
var verified = func() (v struct {
	Node                       int
	Playwright, Base, Midscene string
}) {
	if err := json.Unmarshal(runtimeManifest, &v); err != nil {
		panic(err)
	}
	return
}()
var errRuntime = errors.New("[RUNTIME_MISSING]")
var errRuntimeBusy = errors.New("[RUNTIME_BUSY] 正在安装组件或使用执行环境，请稍后重试")

// A shared lease also covers the desktop's recorder and legacy report parser,
// which live outside the service. No install or Node switch during those calls.
func (w *Workbench) runtimeLease(exclusive bool) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(w.home, "runtime.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	mode := syscall.LOCK_SH
	if exclusive {
		mode = syscall.LOCK_EX
	}
	if err = syscall.Flock(int(f.Fd()), mode|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, errRuntimeBusy
	}
	return f, nil
}
func (w *Workbench) external() bool {
	return filepath.Base(w.root) == "runner" && fileExists(filepath.Join(w.root, "runtime", "manifest.json"))
}
func compareVersions(left, right string) int {
	parse := func(value string) [4]int {
		core, _, pre := strings.Cut(strings.TrimPrefix(value, "v"), "-")
		var parts [4]int
		for i, v := range strings.Split(core, ".") {
			if i < 3 {
				parts[i], _ = strconv.Atoi(v)
			}
		}
		if pre {
			parts[3] = -1
		}
		return parts
	}
	a, b := parse(left), parse(right)
	return slices.Compare(a[:], b[:])
}
func nodeCandidates() []string {
	var paths []string
	if bin, err := exec.LookPath("node"); err == nil {
		paths = append(paths, bin)
	}
	paths = append(paths, "/opt/homebrew/bin/node", "/usr/local/bin/node", "/opt/homebrew/opt/node@24/bin/node", "/usr/local/opt/node@24/bin/node")
	home, _ := os.UserHomeDir()
	for _, root := range []string{os.Getenv("NVM_DIR"), filepath.Join(home, ".nvm")} {
		if !filepath.IsAbs(root) {
			continue
		}
		dir := filepath.Join(root, "versions", "node")
		names, _ := os.ReadDir(dir)
		slices.SortFunc(names, func(a, b os.DirEntry) int { return compareVersions(b.Name(), a.Name()) })
		for _, name := range names {
			if name.IsDir() {
				paths = append(paths, filepath.Join(dir, name.Name(), "bin", "node"))
			}
		}
	}
	return append(paths, "/usr/bin/node")
}
func nodeBinary() string {
	for _, bin := range nodeCandidates() {
		if _, err := exec.LookPath(bin); err == nil {
			return bin
		}
	}
	return "node"
}
func toolsEnv(node string) []string {
	env := slices.DeleteFunc(connection{}.env(), func(item string) bool {
		key, _, _ := strings.Cut(item, "=")
		return key == "NODE_OPTIONS" || key == "NODE_PATH" || key == "PATH"
	})
	return append(env, "PATH="+filepath.Dir(node)+string(os.PathListSeparator)+os.Getenv("PATH"), "NO_COLOR=1", "PLAYWRIGHT_SKIP_BROWSER_GC=1")
}
func toolOutput(ctx context.Context, dir, node, program string, args ...string) string {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.Dir = dir
	cmd.Env = toolsEnv(node)
	cmd.WaitDelay = time.Second
	data, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}
func (w *Workbench) selectNode(ctx context.Context) (path, version string, manual bool) {
	paths := nodeCandidates()
	if raw, err := os.ReadFile(filepath.Join(w.home, "node-path")); err == nil && len(raw) > 0 {
		path = string(raw)
		manual = true
		paths = []string{path}
	}
	for _, candidate := range paths {
		if !filepath.IsAbs(candidate) || filepath.Base(candidate) != "node" || !executable(candidate) {
			continue
		}
		v := strings.TrimPrefix(toolOutput(ctx, w.home, candidate, candidate, "--version"), "v")
		if v == "" {
			continue
		}
		if compareVersions(v, strconv.Itoa(verified.Node)) >= 0 {
			return candidate, v, manual
		}
		if version == "" {
			path, version = candidate, v
		}
	}
	return
}
func (w *Workbench) setNode(path string) error {
	lease, err := w.runtimeLease(true)
	if err != nil {
		return err
	}
	defer lease.Close()
	file := filepath.Join(w.home, "node-path")
	if path == "" {
		err = os.Remove(file)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if !filepath.IsAbs(path) || filepath.Base(path) != "node" || compareVersions(toolOutput(context.Background(), w.home, path, path, "--version"), strconv.Itoa(verified.Node)) < 0 {
		return errors.New("请选择 Node.js 24+ 的 node 可执行文件")
	}
	return writeAtomic(file, []byte(path))
}
func packageVersion(root string) string {
	if root == "" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(root, "package.json"))
	if err != nil {
		return ""
	}
	var p struct{ Version string }
	_ = json.Unmarshal(data, &p)
	return p.Version
}
func componentMatches(dir, id string) bool {
	if dir == "" {
		return false
	}
	modules := filepath.Join(dir, "node_modules")
	if id == "midscene" {
		for _, pkg := range []string{"core", "shared", "web"} {
			if packageVersion(filepath.Join(modules, "@midscene", pkg)) != verified.Midscene {
				return false
			}
		}
		return true
	}
	return id == "base" && packageVersion(filepath.Join(modules, "js-yaml"))+"-"+packageVersion(filepath.Join(modules, "dotenv")) == verified.Base
}
func sizeOf(root string) int64 {
	if root == "" {
		return 0
	}
	path, err := filepath.EvalSymlinks(root)
	if err != nil {
		return 0
	}
	var bytes int64
	_ = filepath.WalkDir(path, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				bytes += info.Size()
			}
		}
		return nil
	})
	return bytes
}
func (w *Workbench) runtimeDir(component string) string {
	version := verified.Base
	if component == "midscene" {
		version = verified.Midscene
	}
	return filepath.Join(w.home, "runtime", component, version)
}
func (w *Workbench) activeDir(component string) string {
	if !w.external() {
		return w.root
	}
	dir := w.runtimeDir(component)
	data, _ := os.ReadFile(filepath.Join(dir, "active"))
	name := string(data)
	if !strings.HasPrefix(name, "install-") || filepath.Base(name) != name {
		return ""
	}
	return filepath.Join(dir, name)
}

type RuntimeComponent struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Path        string `json:"path"`
	Status      string `json:"status"`
	Message     string `json:"message"`
	Size        int64  `json:"size"`
	Installable bool   `json:"installable"`
}
type RuntimeInfo struct {
	Components []RuntimeComponent `json:"components"`
	External   bool               `json:"external"`
	Manual     bool               `json:"manual"`
	Install    RuntimeInstall     `json:"install"`
}
type runtimePaths struct{ node, npm, playwright, base, sdk, loader string }

func (p runtimePaths) cli() string { return filepath.Join(p.playwright, "cli.js") }
func (p runtimePaths) command(ctx context.Context, env []string, args ...string) *exec.Cmd {
	// Match child tools to the explicitly selected Node installation, even
	// when the app was started by Finder with only the system PATH.
	env = slices.DeleteFunc(env, func(kv string) bool {
		k, _, _ := strings.Cut(kv, "=")
		return k == "PATH" || k == "NODE_OPTIONS" || k == "NODE_PATH" || k == "WB_BASE_ROOT" || k == "WB_PLAYWRIGHT_ROOT" || k == "WB_SDK_ROOT"
	})
	env = append(env, "PATH="+filepath.Dir(p.node)+string(os.PathListSeparator)+os.Getenv("PATH"))
	if p.loader != "" {
		u := url.URL{Scheme: "file", Path: p.loader}
		args = append([]string{"--import=" + u.String()}, args...)
		env = append(env, "WB_BASE_ROOT="+p.base, "WB_PLAYWRIGHT_ROOT="+p.playwright, "WB_SDK_ROOT="+p.sdk)
	}
	cmd := exec.CommandContext(ctx, p.node, args...)
	cmd.Env = env
	return cmd
}
func (w *Workbench) paths(node string) runtimePaths {
	p := runtimePaths{node: node, base: w.activeDir("base"), sdk: w.activeDir("midscene")}
	if w.external() {
		p.loader = filepath.Join(w.root, "e2e", "runtime-loader.mjs")
	} else {
		p.playwright = filepath.Join(w.root, "node_modules", "playwright")
	}
	return p
}
func (p *runtimePaths) locateNPM(ctx context.Context, home string) {
	p.npm = filepath.Join(filepath.Dir(p.node), "npm")
	if !executable(p.npm) {
		p.npm, _ = exec.LookPath("npm")
	}
	if p.loader != "" {
		p.playwright = ""
	}
	if p.npm != "" && p.loader != "" {
		if root := toolOutput(ctx, home, p.node, p.npm, "root", "-g"); filepath.IsAbs(root) && !strings.ContainsAny(root, "\n\r") {
			p.playwright = filepath.Join(root, "playwright")
		}
	}
}

type runtimeBrowser struct {
	Path, Directory, Version string
	Ready, Failed            bool
}

func (w *Workbench) probe(ctx context.Context, p runtimePaths, feature string) (map[string]runtimeBrowser, error) {
	ctx, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	cmd := p.command(ctx, toolsEnv(p.node), filepath.Join(w.root, "e2e", "runtime-check.mjs"), feature)
	cmd.Dir = w.home
	cmd.WaitDelay = time.Second
	data, err := cmd.Output()
	var browsers map[string]runtimeBrowser
	if err == nil && (feature == "playwright" || feature == "check") {
		err = json.Unmarshal(data, &browsers)
	}
	return browsers, err
}
func missing(component string) error {
	return fmt.Errorf("%w 请前往「运行环境」安装或修复 %s", errRuntime, component)
}
func (w *Workbench) runnerPaths(ctx context.Context, base, sdk bool, browser string, video bool) (runtimePaths, error) {
	node, v, _ := w.selectNode(ctx)
	p := w.paths(node)
	if compareVersions(v, strconv.Itoa(verified.Node)) < 0 {
		return p, missing("Node.js 24+ 和 npm")
	}
	if !w.external() {
		// The selected Node binary also drives development builds. Package
		// resolution still uses the project's local pnpm installation.
		return p, nil
	}
	if !base {
		p.base = ""
	} else if !componentMatches(p.base, "base") {
		return p, missing("YAML 基础组件")
	}
	if !sdk {
		p.sdk = ""
	} else if !componentMatches(p.sdk, "midscene") {
		return p, missing("Midscene " + verified.Midscene)
	}
	if browser == "" {
		return p, nil
	}
	p.locateNPM(ctx, w.home)
	if p.playwright == "" || !fileExists(p.cli()) || compareVersions(packageVersion(p.playwright), verified.Playwright) < 0 {
		return p, missing("全局 Playwright " + verified.Playwright)
	}
	check := p
	check.base = ""
	check.sdk = ""
	browsers, err := w.probe(ctx, check, "playwright")
	if err != nil {
		return p, missing("兼容的全局 Playwright（不自动降级）")
	}
	if browser == "ego" {
		return p, nil
	}
	if browser == "headless" {
		if !browsers["chromium-headless-shell"].Ready {
			return p, missing("Chromium Headless Shell")
		}
	} else if !browsers["chrome"].Ready && !browsers["chromium"].Ready {
		return p, missing("Chromium 或本机 Chrome")
	}
	if video && !browsers["ffmpeg"].Ready {
		return p, missing("Playwright FFmpeg 录屏组件，或在运行设置中关闭录屏")
	}
	return p, nil
}

func executable(path string) bool { _, err := exec.LookPath(path); return err == nil }
func (w *Workbench) runtimeInfo(ctx context.Context, check bool) RuntimeInfo {
	node, version, manual := w.selectNode(ctx)
	p := w.paths(node)
	external := w.external()
	info := RuntimeInfo{Manual: manual, External: external}
	add := func(id, name, path, ver, status, message string, installable bool, size int64) {
		info.Components = append(info.Components, RuntimeComponent{id, name, ver, path, status, message, size, installable})
	}
	state := func(ready bool) string {
		if ready {
			return "ready"
		}
		return "missing"
	}
	nodeOK := compareVersions(version, strconv.Itoa(verified.Node)) >= 0
	add("node", "Node.js", node, version, state(nodeOK), "需要 24 或以上版本，安装后重新检测", false, sizeOf(node))
	npmVersion := ""
	if nodeOK {
		p.locateNPM(ctx, w.home)
		if p.npm != "" {
			npmVersion = toolOutput(ctx, w.home, node, p.npm, "--version")
		}
	}
	add("npm", "npm", p.npm, npmVersion, state(npmVersion != ""), "随 Node.js 安装，用于管理执行依赖", false, 0)
	pwVersion := packageVersion(p.playwright)
	pwState := "missing"
	pwMessage := "npm 全局安装 · 验证版本 " + verified.Playwright
	if !external {
		pwMessage = "开发环境 · 使用项目 pnpm 依赖"
	}
	var browsers map[string]runtimeBrowser
	if pwVersion != "" && nodeOK {
		switch compareVersions(pwVersion, verified.Playwright) {
		case -1:
			pwState = "update"
			pwMessage = "建议升级到 " + verified.Playwright
		default:
			probe := p
			probe.base = ""
			probe.sdk = ""
			feature := "playwright"
			if check {
				feature = "check"
			}
			var err error
			browsers, err = w.probe(ctx, probe, feature)
			if err == nil {
				pwState = "ready"
				if pwVersion != verified.Playwright {
					pwMessage = "兼容性自检通过，沿用已安装的更高版本"
				}
			} else {
				pwState = "incompatible"
				pwMessage = "自检失败，请检查全局安装。不会自动降级"
			}
		}
	}
	add("playwright", "Playwright", p.playwright, pwVersion, pwState, pwMessage, external && compareVersions(pwVersion, verified.Playwright) <= 0, sizeOf(p.playwright))
	for _, id := range []string{"base", "midscene"} {
		dir, ver, name, description := p.base, verified.Base, "YAML 基础组件", "js-yaml 和 dotenv · 校验、配置、脚本执行"
		probe := p
		probe.playwright = ""
		probe.sdk = ""
		var size int64
		if id == "midscene" {
			dir, ver, name, description = p.sdk, verified.Midscene, "Midscene", "AI、YAML 执行和旧版回放解析"
			probe.base = ""
			probe.sdk = p.sdk
			if pwState == "ready" {
				probe.playwright = p.playwright
			}
		}
		status := "missing"
		if dir != "" {
			if componentMatches(dir, id) {
				status = "ready"
				if check && nodeOK {
					if _, err := w.probe(ctx, probe, id); err != nil {
						status = "incompatible"
						description = "本地加载失败，请修复组件"
					}
				}
			} else {
				status = "incompatible"
			}
		}
		if external {
			size = sizeOf(filepath.Dir(w.runtimeDir(id)))
		}
		add(id, name, dir, ver, status, description, external, size)
	}
	for _, row := range []struct{ id, name, message string }{
		{"chromium", "Chromium", "可视化执行与录制 · 复用匹配版本的缓存"},
		{"chromium-headless-shell", "Chromium Headless Shell", "仅无头执行需要"},
		{"ffmpeg", "Playwright FFmpeg", "仅 Playwright 录屏需要"},
		{"chrome", "Google Chrome", "优先用于可视化执行和录制，使用临时配置"},
	} {
		b := browsers[row.id]
		if row.id == "chrome" && b.Path == "" {
			b.Path = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
			b.Ready = executable(b.Path)
		}
		status := state(b.Ready)
		if b.Failed {
			status = "incompatible"
			row.message = "启动验证失败，请检查本机浏览器和系统权限"
		} else if pwState != "ready" && row.id != "chrome" {
			status = "unknown"
			row.message = "先检测到兼容的 Playwright 才能确定缓存版本"
		}
		add(row.id, row.name, b.Path, b.Version, status, row.message, row.id != "chrome" && pwState == "ready", sizeOf(b.Directory))
	}
	ffmpeg, ego := ffmpegBinary(), egoBinary()
	add("system-ffmpeg", "系统 FFmpeg", ffmpeg, "", state(ffmpeg != ""), "可选 · MP4 转码与 ego lite 录屏", false, sizeOf(ffmpeg))
	add("ego", "ego lite", ego, "", state(ego != ""), "可选 · 安装 ego lite 后启用 CLI", false, sizeOf(ego))
	info.Install, _ = w.installStatus("")
	return info
}
