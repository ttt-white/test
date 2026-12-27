package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/rpc"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	runtimedata "example.com/test/runtime"
)

func TestRuntimePolicy(t *testing.T) {
	for v, want := range map[string]int{"1.65.99": -1, "1.66.1-beta": -1, "1.66.1": 0, "1.66.10": 1, "2.0.0": 1, "v1.100.0": 1} {
		if compareVersions(v, verified.Playwright) != want {
			t.Fatal(v)
		}
	}
	w := newTestApp(t)
	if _, err := w.installRuntime("npm --anything"); err == nil {
		t.Fatal("arbitrary component")
	}
	if _, err := w.installRuntime("playwright"); err == nil {
		t.Fatal("development build must not replace global playwright")
	}
	if w.setNode("/bin/echo") == nil {
		t.Fatal("invalid Node selection")
	}
	if err := w.setNode(nodeBinary()); err != nil {
		t.Fatal(err)
	}
	if node, _, manual := w.selectNode(t.Context()); !manual || node != nodeBinary() {
		t.Fatal(node)
	}
	lease, err := w.runtimeLease(false)
	if err != nil {
		t.Fatal(err)
	}
	if err := w.setNode(""); !errors.Is(err, errRuntimeBusy) {
		t.Fatal(err)
	}
	if _, err := w.installRuntime("chromium"); !errors.Is(err, errRuntimeBusy) {
		t.Fatal(err)
	}
	lease.Close()
	if err := w.setNode(""); err != nil {
		t.Fatal(err)
	}
	if _, _, manual := w.selectNode(t.Context()); manual {
		t.Fatal("manual path still set")
	}
	for _, sample := range []struct{ msg, expect string }{{"npm error code EACCES", "权限"}, {"ENOSPC", "磁盘"}, {"connection reset", "网络"}} {
		output := installOutput{progress: func(int) {}}
		output.Write([]byte(sample.msg + " secret"))
		msg := installError(output.err)
		if strings.Contains(msg, "secret") || !strings.Contains(msg, sample.expect) {
			t.Fatal(msg)
		}
	}
}
func copyNodeFixture(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(nodeBinary())
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, nodeName), data, 0700); err != nil {
		t.Fatal(err)
	}
}
func writeNPMFixture(t *testing.T, dir, script string) {
	t.Helper()
	npm := filepath.Join(dir, "node_modules", "npm", "bin", "npm-cli.js")
	if err := os.MkdirAll(filepath.Dir(npm), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(npm, []byte(script), 0600); err != nil {
		t.Fatal(err)
	}
}
func TestInstallCancelRetryAndRollback(t *testing.T) {
	w := newTestApp(t)
	path := filepath.Join(t.TempDir(), "runner")
	w.root = path
	dir := filepath.Join(path, "runtime", "base")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(path, "runtime", "midscene"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"manifest.json", "base/package.json", "base/package-lock.json", "midscene/package.json", "midscene/package-lock.json"} {
		if err := os.WriteFile(filepath.Join(path, "runtime", name), []byte("{}"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	bin := t.TempDir()
	if runtime.GOOS == "windows" {
		copyNodeFixture(t, bin)
	} else if err := os.Symlink(nodeBinary(), filepath.Join(bin, "node")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	active := filepath.Join(w.runtimeDir("base"), "install-previous")
	os.MkdirAll(active, 0700)
	writeAtomic(filepath.Join(w.runtimeDir("base"), "active"), []byte("install-previous"))
	for _, action := range []string{"cancel", "EACCES", "ENOSPC", "offline"} {
		code := "echo " + action + " >&2; exit 1"
		if action == "cancel" {
			code = "sleep 60"
		}
		if runtime.GOOS == "windows" {
			body := `console.error(` + fmt.Sprintf("%q", action) + `);process.exit(1)`
			if action == "cancel" {
				body = `setTimeout(()=>{},60000)`
			}
			writeNPMFixture(t, bin, `if(process.argv[2]==='root'){console.log(process.cwd());process.exit(0)};`+body)
		} else if err := os.WriteFile(filepath.Join(bin, "npm"), []byte("#!/bin/sh\nif [ \"$1\" = root ]; then echo /tmp/global; exit 0; fi\n"+code+"\n"), 0700); err != nil {
			t.Fatal(err)
		}
		job, err := w.installRuntime("base")
		if err != nil {
			t.Fatal(err)
		}
		if action == "cancel" {
			if _, err := w.installRuntime("base"); !errors.Is(err, errRuntimeBusy) {
				t.Fatal(err)
			}
			deadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(deadline) {
				status, _ := w.installStatus(job.ID)
				if status.Progress >= 10 {
					break
				}
				time.Sleep(time.Millisecond * 5)
			}
			if err = w.cancelInstall(job.ID); err != nil {
				t.Fatal(err)
			}
		}
		select {
		case <-w.installer.done:
		case <-time.After(8 * time.Second):
			t.Fatal("timeout")
		}
		job, err = w.installStatus(job.ID)
		if err != nil || action == "cancel" && job.Status != "canceled" || action != "cancel" && job.Status != "failed" {
			t.Fatal(job, err)
		}
		if job.Current != "base" || job.Status == "failed" && !strings.Contains(job.Stage, "YAML 基础组件") {
			t.Fatal("lost component on failure", job)
		}
		if w.activeDir("base") != active {
			t.Fatal("failed install changed active version")
		}
		if all, _ := os.ReadDir(w.runtimeDir("base")); len(all) != 2 {
			t.Fatal("staging folder leaked", all)
		}
	}
	// A bad prefix must block global mutations, but independent installs
	// should still reach npm ci. The fake ci exits with a distinct error.
	if runtime.GOOS == "windows" {
		writeNPMFixture(t, bin, `if(process.argv[2]==='ci') console.error('ENOSPC'); process.exit(1)`)
	} else if err := os.WriteFile(filepath.Join(bin, "npm"), []byte("#!/bin/sh\nif [ \"$1\" = ci ]; then echo ENOSPC >&2; fi\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := w.runInstall(t.Context(), "playwright"); !errors.Is(err, errNPMRoot) {
		t.Fatal("npm lookup failure reported as a missing executable", err)
	}
	for _, component := range []string{"base", "midscene"} {
		if err := w.runInstall(t.Context(), component); !errors.Is(err, syscall.ENOSPC) {
			t.Fatal("local package installation was blocked by a global lookup", component, err)
		}
	}
}
func TestDesktopRuntimeWithOlderService(t *testing.T) {
	w := newTestApp(t)
	server := rpc.NewServer()
	if err := server.RegisterName("Local", &workspaceService{w}); err != nil {
		t.Fatal(err)
	}
	left, right := net.Pipe()
	go server.ServeConn(left)
	client := &localClient{home: w.home, client: rpc.NewClient(right)}
	defer client.close()
	client.preRuntime.Store(true)
	d := Desktop{client: client}
	update, err := d.BoardChanges("new-service-version")
	if err != nil || update.Board == nil || update.Board.Limit != w.board().Limit || update.Version != "" {
		t.Fatal(update, err)
	}
	if _, err = d.RuntimeStatus(); !errors.Is(err, errServiceUpgrade) {
		t.Fatal(err)
	}
	if _, err = d.InstallRuntime("all"); !errors.Is(err, errServiceUpgrade) {
		t.Fatal(err)
	}
	if job, _ := w.installStatus(""); job.ID != "" {
		t.Fatal("installation must never be emulated on a revision 6 service")
	}
}

func TestDesktopWithRevisionEightService(t *testing.T) {
	w := newTestApp(t)
	server := rpc.NewServer()
	if err := server.RegisterName("Local", &workspaceService{w}); err != nil {
		t.Fatal(err)
	}
	left, right := net.Pipe()
	go server.ServeConn(left)
	client := &localClient{home: w.home, client: rpc.NewClient(right)}
	defer client.close()
	client.preMatrix.Store(true)
	for _, op := range []string{"saveCase", "saveLogin", "saveSuite", "importCases", "saveDataset", "saveShared", "start", "startRun", "previewRun", "api.import", "retry", "review", "runSettings", "previewBackup", "restoreAssets", "quality", "coverage", "setTimedSuite", "checkTimedSuites", "visual.approve"} {
		if err := client.call(t.Context(), op, desktopArgs{}, nil); !errors.Is(err, errServiceUpgrade) {
			t.Errorf("%s: %v", op, err)
		}
	}
	for _, op := range []string{"library", "historyPage", "board"} {
		if err := client.call(t.Context(), op, desktopArgs{}, nil); err != nil {
			t.Errorf("%s: %v", op, err)
		}
	}
}

func TestNoNodeAPIAndHistory(t *testing.T) {
	w, d := apiDesktop(t)
	if err := writeAtomic(filepath.Join(w.home, "node-path"), []byte(filepath.Join(t.TempDir(), "node"))); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") }))
	defer server.Close()
	doc, err := d.PreviewAPIDocument("", testAPI3)
	if err != nil || len(doc.Operations) != 3 {
		t.Fatal(doc, err)
	}
	saved, err := d.SaveCase(apiFixture(server.URL))
	if err != nil {
		t.Fatal(err)
	}
	run := launchAPI(t, d, LaunchRequest{Browser: "api", CaseIDs: []string{saved.ID}, Workers: 1})
	if r := waitAPIRun(t, w, run.ID); r.Status != "passed" {
		t.Fatal(r)
	}
	page, err := d.HistoryPage(HistoryQuery{})
	if err != nil || page.Total != 1 || page.Rows[0].ID != run.ID {
		t.Fatal(page, err)
	}
	if job, _ := w.installStatus(""); job.ID != "" {
		t.Fatal("HTTP-only use must not trigger an install")
	}
}

func TestBoardChanges(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}}
	update, err := d.BoardChanges("")
	if err != nil || update.Board == nil {
		t.Fatal(err)
	}
	check := func(changed bool) {
		t.Helper()
		next, err := d.BoardChanges(update.Version)
		if err != nil || changed != (next.Board != nil) || changed == (next.Version == update.Version) {
			t.Fatal(next, err)
		}
		update = next
	}
	check(false)
	w.clients.Add(1)
	check(true)
	check(false)
	job := &task{run: Run{ID: "r", Status: "running", Workers: 1, Cases: []CaseResult{{Status: "pending"}}}, held: map[int]bool{}, cancel: func() {}}
	w.tasks = append(w.tasks, job)
	w.boardVersion++
	defer func() { w.tasks = nil }()
	check(true)
	w.enqueue(job, &ticket{ready: make(chan struct{})})
	check(true)
	before := update.RunVersions["r"]
	job.apply(event{Index: 0, Type: "step", Status: "running", Text: "click"})
	check(true)
	if update.RunVersions["r"] <= before {
		t.Fatal("missing per-run step update")
	}
	before = update.RunVersions["r"]
	w.clients.Add(1)
	check(true)
	if update.RunVersions["r"] != before {
		t.Fatal("connection change invalidated an unaffected run")
	}
	check(false)
	job.apply(event{Index: 0, Type: "stepEnd", Step: 1, Status: "passed"})
	check(true)
	w.release(job, 0)
	check(true)
	w.setLimit(2)
	check(true)
	w.stopLocked(job)
	check(true)
	w.timedMessage("跳过", "")
	check(true)
}

// Called only by verify-portable, after the DMG's own service was started with
// a private HOME, cache, browser directory and npm prefix. Never install using
// the developer's global npm configuration or a production workspace.
func TestPortableRuntimeRPC(t *testing.T) {
	home := os.Getenv("WORKBENCH_VERIFY_HOME")
	if home == "" {
		t.Skip("run pnpm verify:portable")
	}
	if !strings.HasPrefix(filepath.Base(filepath.Dir(home)), "workbench-portable-") || !fileExists(servicePath(home)) {
		t.Fatal("need isolated service")
	}
	c := &localClient{home: home}
	defer c.close()
	d := Desktop{client: c}
	info, err := d.RuntimeStatus()
	if err != nil || !info.External || info.Components[0].Status == "ready" {
		t.Fatal(info, err)
	}
	lib, err := d.Library()
	if err != nil || len(lib.Cases) != 2 || lib.Cases[0].ID != "portable-observation" {
		t.Fatal(err)
	}
	page, err := d.HistoryPage(HistoryQuery{})
	if err != nil || page.Total != 1 || page.Rows[0].ID != "previous-release" {
		t.Fatal("prior history not restored", err)
	}
	prior, err := d.RunDetail("previous-release")
	if err != nil || len(prior.Cases) != 1 || len(prior.Cases[0].Steps) != 1 || prior.Cases[0].Steps[0].Text != "既有步骤" {
		t.Fatal("legacy detail", err)
	}
	if _, err = d.Start([]string{lib.Cases[0].ID}, "headless", false, 1); errorCode(err) != 6 {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "ok") }))
	defer server.Close()
	in := APIDebugInput{ID: "portable", Case: apiFixture(server.URL)}
	target, err := d.PreviewAPIRequest(in)
	if err != nil {
		t.Fatal(err)
	}
	in.PreviewKey = target.PreviewKey
	if response, err := d.SendAPIRequest(in); err != nil || response.Stats.Status != 200 {
		t.Fatal(response, err)
	}
	if err = d.ChooseNode(true); err != nil {
		t.Fatal(err)
	}
	info, err = d.RuntimeStatus()
	if err != nil || info.Components[0].Status != "ready" || info.Components[2].Path != filepath.Join(filepath.Dir(home), "prefix", "lib", "node_modules", "playwright") {
		t.Fatal(info, err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Minute)
	defer cancel()
	for _, id := range []string{"playwright", "base", "chromium-headless-shell", "midscene", "all"} {
		job, err := d.InstallRuntime(id)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := d.InstallRuntime(id); errorCode(err) != 6 {
			t.Fatal("another window started duplicate installation", err)
		}
		last := 0
		for job.Status == "running" && ctx.Err() == nil {
			time.Sleep(150 * time.Millisecond)
			job, err = d.RuntimeInstallStatus(job.ID)
			if job.Progress < last || job.Progress > 100 {
				t.Fatal("unexpected install progress", job.Progress, last)
			}
			last = job.Progress
			if err != nil {
				t.Fatal(err)
			}
		}
		if job.Status != "done" || job.Progress != 100 {
			t.Fatal(job)
		}
		if id == "playwright" && os.Getenv("WORKBENCH_VERIFY_DOWNLOAD") == "1" {
			if _, err := d.Start(nil, "headless", true, 1); errorCode(err) != 6 || !strings.Contains(err.Error(), "Headless Shell") {
				t.Fatal("uninstalled browser", err)
			}
		}
		if id == "chromium-headless-shell" {
			// Run a real browser case on just the base modules and Playwright,
			// before any Midscene files exist in this isolated environment.
			r, err := d.Start([]string{lib.Cases[0].ID}, "headless", false, 1)
			if err != nil {
				t.Fatal(err)
			}
			for !complete(r) && ctx.Err() == nil {
				time.Sleep(150 * time.Millisecond)
				r, err = d.RunDetail(r.ID)
				if err != nil {
					t.Fatal(err)
				}
			}
			if r.Status != "passed" || !r.Cases[0].Screenshot || r.Cases[0].Capture == nil || r.Cases[0].Capture.Count != 2 {
				t.Fatal("script without SDK", r)
			}
			if _, err = d.Start([]string{lib.Cases[1].ID}, "headless", false, 1); errorCode(err) != 6 || !strings.Contains(err.Error(), "Midscene") {
				t.Fatal("AI without SDK", err)
			}
		}
		if id == "base" {
			example := lib.Cases[0]
			example.Mode = "yaml"
			example.YAML = "web: {url: '" + example.URL + "'}\ntasks: [{flow: [{sleep: 1}]}]"
			input, err := d.SaveCase(example)
			if err != nil || input.YAML != example.YAML {
				t.Fatal("YAML base component required the SDK", err)
			}
			if _, err = d.SaveCase(lib.Cases[0]); err != nil {
				t.Fatal(err)
			}
		}
	}
	info, err = d.CheckRuntime()
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range info.Components {
		if row.ID == "firefox" || row.ID == "webkit" || row.ID == "ego" || row.ID == "system-ffmpeg" || row.ID == "chrome" {
			continue
		}
		if row.Status != "ready" {
			t.Fatal(row)
		}
	}
	t.Log("verified isolated global npm, shared components and matching browsers")
}

// This isolated npm double records exactly which mutations the installer asks
// for. It neither invokes npm nor changes the machine's global installation.
func TestGlobalRuntimeVersionsAndPaths(t *testing.T) {
	w := newTestApp(t)
	dir := t.TempDir()
	file := func(path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0700); err != nil {
			t.Fatal(err)
		}
	}
	w.root = filepath.Join(dir, "runner")
	file(filepath.Join(w.root, "runtime", "manifest.json"), string(runtimedata.Manifest))
	node := filepath.Join(dir, "tools with space", nodeName)
	if runtime.GOOS == "windows" {
		copyNodeFixture(t, filepath.Dir(node))
		file(filepath.Join(w.root, "e2e", "runtime-loader.mjs"), "")
		file(filepath.Join(w.root, "e2e", "runtime-check.mjs"), `import {existsSync} from 'node:fs';if(existsSync(process.env.FIXTURE+'/incompatible'))process.exit(1); console.log('{"chrome":{"Ready":true}}')`)
		writeNPMFixture(t, filepath.Dir(node), `const fs=require('node:fs'), path=require('node:path');const args=process.argv.slice(2);const dir=process.env.FIXTURE
 if(args[0]==='root') console.log(path.join(dir,'global'))
 else if(args[0]==='--version') console.log('11.3.0')
 else if(args.slice(0,3).join(' ')==='install -g playwright@1.66.1'){
 fs.appendFileSync(path.join(dir,'changes'),args.join(' '));fs.writeFileSync(path.join(dir,'global/playwright/package.json'),'{"version":"1.66.1"}')
 } else process.exit(1)`)
	} else {
		file(node, `#!/bin/sh
if [ "$1" = "--version" ]; then echo v24.2.0; exit; fi
if [ -f "$FIXTURE/incompatible" ]; then exit 1; fi
echo '{"chrome":{"Ready":true}}'
`)
		file(filepath.Join(filepath.Dir(node), "npm"), `#!/bin/sh
if [ "$1" = "root" ]; then echo "$FIXTURE/global"; exit; fi
if [ "$1" = "--version" ]; then echo 11.3.0; exit; fi
echo "$*" >> "$FIXTURE/changes"
if [ "$1 $2 $3" = "install -g playwright@1.66.1" ]; then echo '{"version":"1.66.1"}' > "$FIXTURE/global/playwright/package.json"; exit; fi
exit 1
`)
	}
	t.Setenv("FIXTURE", dir)
	if err := w.setNode(node); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "global", "playwright")
	file(filepath.Join(path, "cli.js"), "")
	versionFile := filepath.Join(path, "package.json")
	version := func(value string) { file(versionFile, fmt.Sprintf(`{"version":%q}`, value)) }
	get := func(id string) RuntimeComponent {
		t.Helper()
		for _, c := range w.runtimeInfo(t.Context(), false).Components {
			if c.ID == id {
				return c
			}
		}
		t.Fatal("missing component", id)
		return RuntimeComponent{}
	}
	version("1.65.0")
	if c := get("playwright"); c.Status != "update" || !c.Installable {
		t.Fatal(c)
	}
	if _, err := w.runnerPaths(t.Context(), false, false, "headed", false); !errors.Is(err, errRuntime) {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "changes")); !os.IsNotExist(err) {
		t.Fatal("silent install")
	}
	if err := w.runInstall(t.Context(), "playwright"); err != nil {
		t.Fatal(err)
	}
	if c := get("playwright"); c.Status != "ready" || c.Version != verified.Playwright {
		t.Fatal(c)
	}
	if p, err := w.runnerPaths(t.Context(), false, false, "headed", false); err != nil || p.node != node {
		t.Fatal(p, err)
	}
	if p, err := w.runnerPaths(t.Context(), false, false, "headless", false); runtime.GOOS == "windows" {
		if err != nil || p.channel != "chrome" {
			t.Fatal("headless system fallback", p, err)
		}
	} else if !errors.Is(err, errRuntime) {
		t.Fatal(err)
	}
	if _, err := w.runnerPaths(t.Context(), false, false, "headed", true); !errors.Is(err, errRuntime) {
		t.Fatal(err)
	}
	version("1.68.0")
	if c := get("playwright"); c.Status != "ready" || c.Installable {
		t.Fatal(c)
	}
	if err := w.runInstall(t.Context(), "playwright"); err != nil {
		t.Fatal(err)
	}
	file(filepath.Join(dir, "incompatible"), "")
	if c := get("playwright"); c.Status != "incompatible" || c.Installable {
		t.Fatal(c)
	}
	for _, id := range []string{"playwright", "all"} {
		if err := w.runInstall(t.Context(), id); !errors.Is(err, errNewerPlaywright) {
			t.Fatal(id, err)
		}
	}
	changes, _ := os.ReadFile(filepath.Join(dir, "changes"))
	if strings.Count(string(changes), "install -g") != 1 || packageVersion(path) != "1.68.0" {
		t.Fatal("downgraded or reinstalled", string(changes))
	}
	version(verified.Playwright)
	job, err := w.installRuntime("all")
	if err != nil {
		t.Fatal(err)
	}
	<-w.installer.done
	job, err = w.installStatus(job.ID)
	if err != nil || job.Status != "failed" || job.Component != "all" || job.Current != "playwright" ||
		!strings.Contains(job.Stage, "Playwright") || job.Error != errModuleLoad.Error() {
		t.Fatal("loading failure reported as a download failure", job, err)
	}
	if err := os.Rename(node, node+".moved"); err != nil {
		t.Fatal(err)
	}
	if c := get("node"); c.Status != "missing" || c.Path != node {
		t.Fatal(c)
	}
	if runtime.GOOS != "windows" {
		file(node, "#!/bin/sh\necho v22.12.0\n")
	}
	if err := w.setNode(node); err == nil {
		t.Fatal("accepted Node 22")
	}
	if c := get("node"); c.Status != "missing" {
		t.Fatal(c)
	}
	if err := w.setNode(""); err != nil {
		t.Fatal(err)
	}
	if c := get("node"); c.Status != "ready" || c.Path == node {
		t.Fatal(c)
	}
}

func TestUnattendedMissingRuntime(t *testing.T) {
	w := newTestApp(t)
	grantForTest(t, w, ProjectGrant{ProjectID: "default", Read: true, Run: true, Script: true})
	if err := writeAtomic(filepath.Join(w.home, "node-path"), []byte(filepath.Join(t.TempDir(), "node"))); err != nil {
		t.Fatal(err)
	}
	c, err := w.SaveCase(TestCase{Name: "draft", ProjectID: "default", URL: "https://test.invalid/", Mode: "script", Script: "return"})
	if err != nil {
		t.Fatal(err)
	}
	for _, source := range []string{"cli", "mcp"} {
		_, err = w.agent(source, agentInput{Op: "run_tests", CaseIDs: []string{c.ID}, Headless: true})
		if errorCode(err) != 6 || !strings.Contains(err.Error(), "[RUNTIME_MISSING]") {
			t.Fatal(source, err)
		}
	}
	d := Desktop{client: &localClient{direct: w}}
	suite, err := d.SaveSuite(Suite{Name: "schedule", CaseIDs: []string{c.ID}, Browser: "headless", Workers: 1})
	if err != nil {
		t.Fatal(err)
	}
	preview, err := d.PreviewRun(LaunchRequest{SuiteID: suite.ID})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Add(24 * time.Hour)
	cfg := TimedSuite{SuiteID: suite.ID, Frequency: "daily", At: now.Format("15:04"), PreviewKey: preview.PreviewKey}
	if err = d.SetTimedSuite(cfg, true); err != nil {
		t.Fatal(err)
	}
	if err = w.checkTimedSuites(now); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(w.Library().Timed[0].Paused, "[RUNTIME_MISSING]") {
		t.Fatal(w.Library().Timed)
	}
	if job, _ := w.installStatus(""); job.ID != "" || len(w.board().Active) > 0 {
		t.Fatal("unsolicited background work")
	}
}
