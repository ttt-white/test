package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unsafe"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"golang.org/x/sys/windows"
)

func checkPrivateFile(t *testing.T, path string) {
	t.Helper()
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := sd.DACL()
	if err != nil || dacl == nil {
		t.Fatal("expected a private DACL", sd.String(), err)
	}
	var found bool
	for i := uint32(0); i < uint32(dacl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err = windows.GetAce(dacl, i, &ace); err != nil || ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			t.Fatal("unexpected access entry", sd.String(), err)
		}
		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if sid.Equals(user.User.Sid) {
			found = true
		} else if !sid.IsWellKnown(windows.WinLocalSystemSid) {
			t.Fatal("file accessible to another account", sd.String())
		}
	}
	if !found {
		t.Fatal("missing current account in DACL", sd.String())
	}
}

func TestWindowsTools(t *testing.T) {
	if got := loaderURL(`C:\程序 文件\A#1%\runner\e2e\runtime-loader.mjs`); got != "file:///C:/%E7%A8%8B%E5%BA%8F%20%E6%96%87%E4%BB%B6/A%231%25/runner/e2e/runtime-loader.mjs" {
		t.Fatal(got)
	}
	if got := loaderURL(`\\server\share name\a.mjs`); got != "file://server/share%20name/a.mjs" {
		t.Fatal(got)
	}
	setup := windowsSetup(`C:\O'Brien 的项目\Test.exe`, `C:\数据 文件`, true, "{}")
	for _, cmd := range []string{setup.CLI, setup.Codex, setup.Claude} {
		if strings.Contains(cmd, "/usr/bin") || !strings.Contains(cmd, `'C:\O''Brien 的项目\Test.exe'`) || !strings.Contains(cmd, `C:\数据 文件`) {
			t.Fatal(cmd)
		}
	}
	for _, key := range []string{"Path", "Node_Options", "midscene_model_api_key", "wb_report_pipe"} {
		if envKey(key+"=ignored") != strings.ToUpper(key) {
			t.Fatal(key)
		}
	}
	if validServiceAddress(`\\remote\pipe\midscene-service-workbench-XYZ`) || validServiceAddress(`\\.\pipe\other`) {
		t.Fatal("unexpected address accepted")
	}
}

func TestWindowsReporter(t *testing.T) {
	for _, cancelRun := range []bool{false, true} {
		ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
		script := `const pipe = require('node:net').connect(process.env.WB_REPORT_PIPE)
 setTimeout(()=>process.exit(2), 15000).unref()
 const send = (index) => pipe.write(JSON.stringify({type:'step', index, text:'已处理'})+'\n')
 console.log('ordinary diagnostics must never become report events')
 pipe.on('connect',()=>{ send(0); if(!process.env.TEST_CANCEL) { for(let i=1;i<2500;i++) send(i); } })
 pipe.on('data',chunk=>{ if(chunk.toString().trim()==='stop'){send(1);} })`
		cmd := exec.CommandContext(ctx, nodeBinary(), "-e", script)
		cmd.Env = toolsEnv(nodeBinary())
		if cancelRun {
			cmd.Env = append(cmd.Env, "TEST_CANCEL=1")
		}
		reader, wait, err := startReporter(ctx, cmd)
		if err != nil {
			cancel()
			t.Fatal(err)
		}
		scanner := bufio.NewScanner(reader)
		count := 0
		for scanner.Scan() {
			var e event
			if json.Unmarshal(scanner.Bytes(), &e) != nil || e.Index != count || e.Text != "已处理" {
				cancel()
				reader.Close()
				wait()
				t.Fatal("event stream corrupted")
			}
			count++
			if cancelRun && count == 2 || !cancelRun && count == 2500 {
				break
			}
			if cancelRun && count == 1 {
				cancel()
			}
		}
		reader.Close()
		err = wait()
		cancel()
		if err != nil || scanner.Err() != nil || cancelRun && count != 2 || !cancelRun && count != 2500 {
			t.Fatal(count, err, scanner.Err())
		}
	}
}

func TestWindowsReporterEarlyExit(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, nodeBinary(), "-e", "process.exit(2)")
	cmd.Env = toolsEnv(nodeBinary())
	if _, _, err := startReporter(ctx, cmd); !errors.Is(err, errReporterDisconnected) || ctx.Err() != nil {
		t.Fatal("a runner that exited before connecting should unblock Accept immediately", err, ctx.Err())
	}
}

func TestWindowsJobStopsWorkers(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	const script = `const worker = require('node:child_process').spawn(process.execPath,
  ['-e', 'setTimeout(()=>{},60000)'], {stdio:'ignore', windowsHide:true})
require('node:fs').writeFileSync('child.pid',String(worker.pid))`
	cmd := exec.CommandContext(ctx, nodeBinary(), "-e", script)
	cmd.Dir = t.TempDir()
	cmd.Env = toolsEnv(nodeBinary())
	wait, err := startManaged(ctx, cmd, false)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		cancel()
		_ = wait()
	}()
	var pid uint32
	waitFor(t, func() bool {
		data, err := os.ReadFile(filepath.Join(cmd.Dir, "child.pid"))
		if err == nil {
			_, err = fmt.Sscan(string(data), &pid)
		}
		return err == nil && pid != 0
	})
	child, err := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(child)
	cancel()
	if status, err := windows.WaitForSingleObject(child, 5000); err != nil || status != windows.WAIT_OBJECT_0 {
		t.Fatal("cancellation left a worker running", status, err)
	}
}

func TestWindowsBrowserChecks(t *testing.T) {
	w := newTestApp(t)
	bin := filepath.Join(w.home, "browser.exe")
	if err := os.WriteFile(bin, []byte("broken"), 0700); err != nil {
		t.Fatal(err)
	}
	p := w.paths(nodeBinary())
	observe := func(checked, broken bool) runtimeBrowser {
		browsers := map[string]runtimeBrowser{"chrome": {Path: bin, Ready: !broken, Failed: broken}}
		(&Workbench{home: w.home}).browserChecks(p, browsers, checked)
		return browsers["chrome"]
	}
	observe(true, true)
	if b := observe(false, false); b.Ready || !b.Failed {
		t.Fatal("forgot a failed browser on the next quick probe", b)
	}
	observe(true, false)
	if b := observe(false, false); !b.Ready || b.Failed {
		t.Fatal("a successful check should clear the failure", b)
	}
	observe(true, true)
	if err := os.WriteFile(bin, []byte("new binary"), 0700); err != nil {
		t.Fatal(err)
	}
	if b := observe(false, false); !b.Ready || b.Failed {
		t.Fatal("stale failure after a browser update", b)
	}
}

var windowsUI = flag.Bool("windows-ui", false, "check the desktop window using WebView2 (build with workbench_native_test)")
var windowsApp = flag.String("windows-app", "", "run the packaged Windows app in an isolated test workspace")

// The release check is opt-in. It runs the actual packaged service, CLI and
// MCP with a fresh global npm prefix, browser cache and application data.
func TestWindowsDistribution(t *testing.T) {
	if *windowsApp == "" {
		t.Skip("run pnpm verify:windows")
	}
	source, err := filepath.Abs(*windowsApp)
	if err != nil || packagedRuntime(source) == "" || !fileExists(source) {
		t.Fatal("缺少 Windows 独立版，请先运行 pnpm build:windows")
	}
	root, err := os.MkdirTemp(t.TempDir(), "workbench-portable-")
	if err != nil {
		t.Fatal(err)
	}
	app := filepath.Join(root, "测试 程序")
	home := filepath.Join(root, "本机 工作区")
	for _, dir := range []string{app, home} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	exe := filepath.Join(app, "Test.exe")
	if err := os.CopyFS(filepath.Join(app, "runner"), os.DirFS(packagedRuntime(source))); err != nil {
		t.Fatal(err)
	}
	binary, err := os.ReadFile(source)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(exe, binary, 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 16*time.Minute)
	defer cancel()
	prefix := filepath.Join(root, "全局 npm")
	env := append(toolsEnv(nodeBinary()), "MIDSCENE_WORKBENCH_HOME="+home, "npm_config_prefix="+prefix, "npm_config_cache="+filepath.Join(root, "cache"), "npm_config_userconfig="+filepath.Join(root, ".npmrc"), "PLAYWRIGHT_BROWSERS_PATH="+filepath.Join(root, "browsers"))
	command := func(args ...string) *exec.Cmd {
		cmd := exec.CommandContext(ctx, exe, args...)
		cmd.Dir = root
		cmd.Env = env
		return cmd
	}
	if err = writeAtomic(filepath.Join(home, "node-path"), []byte(filepath.Join(root, "missing", "node.exe"))); err != nil {
		t.Fatal(err)
	}
	service := command("workbench-service")
	service.Stderr = os.Stderr
	if err = service.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = service.Process.Kill(); _ = service.Wait() }()
	c := &localClient{root: packagedRuntime(exe), home: home}
	defer c.close()
	for end := time.Now().Add(20 * time.Second); time.Now().Before(end); {
		if c.client, err = c.dial(); err == nil {
			break
		}
		time.Sleep(80 * time.Millisecond)
	}
	if err != nil {
		t.Fatal("connection", err)
	}
	d := Desktop{client: c}
	info, err := d.RuntimeStatus()
	if err != nil || !info.External || info.Components[0].Status != "missing" {
		t.Fatal("missing node", err, info)
	}
	if *windowsUI {
		t.Run("WebView2", func(t *testing.T) {
			self, err := os.Executable()
			if err != nil {
				t.Fatal(err)
			}
			windowCtx, stop := context.WithTimeout(ctx, 65*time.Second)
			defer stop()
			ui := exec.CommandContext(windowCtx, self, "-test.run=^$")
			ui.Env = append(env, "HOME="+root, "WORKBENCH_VERIFY_HOME="+home, "WORKBENCH_NATIVE_SAMPLE=fresh")
			ui.WaitDelay = time.Second
			data, err := ui.CombinedOutput()
			if err != nil || !strings.Contains(string(data), "PASS native MyGo window") {
				t.Fatal("native WebView2", err, string(data))
			}
		})
	}
	t.Run("Runtime", func(t *testing.T) {
		if err = d.ChooseNode(true); err != nil {
			t.Fatal(err)
		}
		info, err = d.RuntimeStatus()
		if err != nil || info.Components[2].Path != filepath.Join(prefix, "node_modules", "playwright") {
			t.Fatal("isolated npm prefix", err, info)
		}
		for _, id := range []string{"playwright", "base", "midscene", "all"} {
			t.Log("installing", id)
			job, err := d.InstallRuntime(id)
			if err != nil {
				t.Fatal(err)
			}
			for job.Status == "running" && ctx.Err() == nil {
				time.Sleep(300 * time.Millisecond)
				job, err = d.RuntimeInstallStatus(job.ID)
				if err != nil {
					t.Fatal(err)
				}
			}
			if job.Status != "done" || job.Progress != 100 {
				t.Fatal(job)
			}
		}
		doctor, err := command("agent", "doctor", "--json").Output()
		var status agentReply
		if err != nil || json.Unmarshal(doctor, &status) != nil || status["node"] != true || status["playwright"] != true {
			t.Fatal("CLI doctor", err, string(doctor))
		}
		client := mcp.NewClient(&mcp.Implementation{Name: "release-check", Version: "1"}, nil)
		session, err := client.Connect(ctx, &mcp.CommandTransport{Command: command("mcp")}, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer session.Close()
		list, err := session.ListTools(ctx, nil)
		if err != nil || len(list.Tools) != len(toolNames) {
			t.Fatal("MCP", err)
		}
		t.Log("CLI and MCP connected", len(list.Tools))
		info, err = d.CheckRuntime()
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range info.Components {
			t.Log(row.Name, row.Status, row.Version)
			switch row.ID {
			case "ego", "system-ffmpeg", "chrome", "msedge":
				continue
			}
			if row.Status != "ready" {
				t.Error(row)
			}
		}
		if output, err := command("e2e", "--smoke", "--headless").CombinedOutput(); err != nil {
			t.Fatal(err, string(output))
		} else {
			t.Log(string(output))
		}
		history, err := d.HistoryPage(HistoryQuery{})
		if err != nil || history.Total != 1 {
			t.Fatal("invalid run history", err)
		}
		result, err := d.RunDetail(history.Rows[0].ID)
		if err != nil || result.Status != "passed" || len(result.Cases) != 1 || !result.Cases[0].Screenshot || len(result.Cases[0].Steps) < 3 || !result.Report {
			t.Fatal(fmt.Sprint("invalid result ", result.Status), err)
		}
		verifyWindowsBatches(t, &d, home)
		t.Log("verifying a real Midscene action with a local model fixture")
		server, clicks, plans := localModelFixture(t)
		defer server.Close()
		row, err := d.SaveCase(TestCase{Name: "本地模型", ProjectID: "default", URL: server.URL + "/test", Mode: "ai", Steps: "点击按钮", Expected: "Done"})
		if err != nil {
			t.Fatal(err)
		}
		ai := command("e2e", "--headless", "--case", row.ID, "--model", "env")
		ai.Env = append(ai.Env, "MIDSCENE_MODEL_NAME=deepseek-flash", "MIDSCENE_MODEL_FAMILY=deepseek", "MIDSCENE_MODEL_PROTOCOL=openai-chat", "MIDSCENE_MODEL_API_KEY="+demoKey, "MIDSCENE_MODEL_BASE_URL="+server.URL+"/v1")
		if output, err := ai.CombinedOutput(); err != nil || clicks.Load() != 1 || plans.Load() < 2 {
			t.Fatal("Midscene fixture", err, clicks.Load(), plans.Load(), string(output))
		}
		latest, err := d.HistoryPage(HistoryQuery{})
		if err != nil || latest.Total != 4 || len(latest.Rows) == 0 {
			t.Fatal("incomplete history", err)
		}
		result, err = d.RunDetail(latest.Rows[0].ID)
		if err != nil || !result.Replay || len(result.Cases) != 1 || !result.Cases[0].Generated || result.Cases[0].Capture == nil || result.Cases[0].Capture.Count != 1 {
			t.Fatal("AI replay or generated script incomplete", err, result.Cases)
		}
		checkSecret(t, filepath.Join(home, "runs"))
		t.Run("SystemBrowser", func(t *testing.T) {
			verifySystemBrowser(t, packagedRuntime(exe), prefix)
		})
	})
}

// Deliberately create an unusable shell in a new, empty cache. The recorder
// and the test runner should both use a working system browser after a local
// check, even though the broken executable still exists.
func verifySystemBrowser(t *testing.T, runner, prefix string) {
	if systemBrowserPath("msedge") == "" && systemBrowserPath("chrome") == "" {
		t.Skip("no system Edge or Chrome to fall back to")
	}
	w := newTestApp(t)
	w.root = runner
	w.state.Video = "off"
	cache := t.TempDir()
	t.Setenv("PLAYWRIGHT_BROWSERS_PATH", cache)
	t.Setenv("npm_config_prefix", prefix)
	t.Setenv("npm_config_cache", filepath.Join(cache, "npm-cache"))
	t.Setenv("npm_config_userconfig", filepath.Join(cache, ".npmrc"))
	p := w.paths(nodeBinary())
	p.locateNPM(t.Context(), w.home)
	list, err := w.probe(t.Context(), p, "playwright")
	invalid := list["chromium-headless-shell"].Path
	rel, pathErr := filepath.Rel(cache, invalid)
	if err != nil || pathErr != nil || !filepath.IsLocal(rel) || rel == "." {
		t.Fatal("expected private browser cache", err, pathErr, invalid)
	}
	if err := os.MkdirAll(filepath.Dir(invalid), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(invalid, []byte("not a browser"), 0700); err != nil {
		t.Fatal(err)
	}
	list, err = w.probe(t.Context(), p, "check")
	if err != nil || !list["chromium-headless-shell"].Failed {
		t.Fatal("self-check missed the broken shell", err, list)
	}
	want := "msedge"
	if list["chrome"].Ready {
		want = "chrome"
	}
	if !list[want].Ready {
		t.Fatal("no usable system browser", list)
	}
	t.Log("verified fallback to", want, list[want].Version)
	recorder := &Workbench{root: runner, home: w.home}
	if desktop, err := recorder.runnerPaths(t.Context(), false, false, "headed", false); err != nil || desktop.channel != want {
		t.Fatal("unexpected recorder browser", desktop.channel, err)
	}
	batch, err := w.launch(nil, "headless", true, 1, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, batch.done)
	if batch.runtime.channel != want || batch.run.Status != "passed" || !batch.run.Cases[0].Screenshot {
		t.Fatal("headless fallback failed", batch.runtime.channel, batch.run.Status, batch.run.Error, batch.run.Cases)
	}
}

// Run two simultaneous real Midscene workers against a local page. Hold both
// navigations until we can cancel the first batch or release the second.
func verifyWindowsBatches(t *testing.T, d *Desktop, home string) {
	t.Helper()
	var active atomic.Int32
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path != "/local" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		active.Add(1)
		defer active.Add(-1)
		select {
		case <-req.Context().Done():
		case <-release:
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, "<title>本地验证</title>")
		case <-time.After(30 * time.Second):
			w.WriteHeader(http.StatusRequestTimeout)
		}
	}))
	defer srv.Close()
	var ids []string
	for _, name := range []string{"并发一", "并发二"} {
		row, err := d.SaveCase(TestCase{Name: name, Mode: "yaml", ProjectID: "default", URL: srv.URL + "/local", YAML: "tasks:\n  - name: 本地验证\n    flow:\n      - javascript: |\n          if (document.title !== '本地验证') throw Error('页面不匹配')\n      - recordToReport: 已完成"})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, row.ID)
	}
	for _, want := range []string{"canceled", "passed"} {
		t.Log("verifying parallel Midscene YAML", want)
		run, err := d.Start(ids, "headless", false, 2)
		if err != nil {
			t.Fatal(err)
		}
		for until := time.Now().Add(100 * time.Second); active.Load() != 2 && time.Now().Before(until); {
			if run, err = d.RunDetail(run.ID); err != nil || complete(run) {
				t.Fatal("ended before both workers connected", err, run.Status, run.Error, run.Cases)
			}
			time.Sleep(200 * time.Millisecond)
		}
		if active.Load() != 2 {
			_ = d.StopRun(run.ID)
			t.Fatal("parallel workers failed to start", run.Status, run.Cases)
		}
		if want == "canceled" {
			if err = d.StopRun(run.ID); err != nil {
				t.Fatal(err)
			}
		} else {
			close(release)
		}
		for until := time.Now().Add(100 * time.Second); !complete(run) && time.Now().Before(until); {
			time.Sleep(250 * time.Millisecond)
			if run, err = d.RunDetail(run.ID); err != nil {
				t.Fatal(err)
			}
		}
		if run.Status != want || run.Workers != 2 || !run.Report || len(run.Cases) != 2 || run.Error != "" {
			t.Fatal("batch", run.Status, run.Error, run.Cases)
		}
		waitFor(t, func() bool { return active.Load() == 0 })
		dir := filepath.Join(home, "runs", run.ID)
		if !fileExists(filepath.Join(dir, "index.html")) || !fileExists(filepath.Join(dir, "result.json")) || fileExists(filepath.Join(dir, "input.json")) {
			t.Fatal("incomplete report")
		}
		for i, c := range run.Cases {
			if c.Status != want || want == "passed" && (!run.Replay || !c.Screenshot || c.Video == "" || len(c.Steps) < 3 || !fileExists(filepath.Join(dir, videoName(i, c.Video)))) {
				t.Fatal("incomplete case evidence", run.Replay, c)
			}
		}
	}
}
