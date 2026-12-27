//go:build workbench_native_test && (darwin || windows)

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"example.com/test/scripts"
	"github.com/egoist/mygo"
)

// TestMain is required for the macOS main thread. Only local checks build
// this harness. It has a private WebView session, no dev server, no inspector
// and connects to an already-running service from the portable build.
func TestMain(m *testing.M) {
	home := os.Getenv("WORKBENCH_VERIFY_HOME")
	if home == "" {
		os.Exit(m.Run())
	}
	tmp := filepath.Dir(home)
	if filepath.Clean(os.Getenv("HOME")) != tmp || !strings.HasPrefix(filepath.Base(tmp), "workbench-portable-") || !fileExists(servicePath(home)) {
		panic("expected an isolated portable service")
	}
	root := filepath.Join(tmp, appName+".app", "Contents", "Resources", "runner")
	if runtime.GOOS == "windows" {
		root = filepath.Join(tmp, "测试 程序", "runner")
	}
	c := &localClient{home: home, root: root}
	var err error
	c.client, err = c.dial()
	if err != nil {
		panic(err)
	}
	app := &Desktop{client: c, media: &Workbench{home: home, root: root}}
	info, err := app.RuntimeStatus()
	if err != nil || !info.External || info.Components[0].Status != "missing" {
		panic("expected missing Node")
	}
	dist := os.DirFS(filepath.Join(projectRoot(), "dist"))
	workers, err := fs.Glob(dist, "assets/difference.worker-*.js")
	if err != nil || len(workers) != 1 {
		panic("expected a production screenshot worker")
	}
	sample := os.Getenv("WORKBENCH_NATIVE_SAMPLE")
	metrics := sample == "1000" || sample == "5000" || sample == "history"
	var code string
	if metrics {
		size := 1000
		if sample == "5000" {
			size = 5000
		}
		// The same measurement functions run in all three engines. Fixtures
		// already live on disk here. Keep the real MyGo bindings in place.
		code = strings.ReplaceAll(scripts.NativeMetrics, "export ", "") + fmt.Sprintf(
			"\nprepareFixture({seed:false}); return JSON.stringify(await measureFixture({size:%d,history:%t}))", size, sample == "history")
	} else {
		lib, err := app.Library()
		fresh := sample == "fresh" && len(lib.Cases) > 0 && lib.Cases[0].ID == "todo-add"
		upgrade := sample == "" && len(lib.Cases) == 2 && lib.Cases[0].ID == "portable-observation"
		if err != nil || (!fresh && !upgrade) {
			panic("expected the portable fixtures")
		}
		// EvalContext runs a function body, so strip the module export as for NativeMetrics.
		check := strings.Replace(scripts.NativeCheck, "export ", "", 1)
		code = strings.Replace(check, "__WORKER_FILE__", filepath.Base(workers[0]), 1) + fmt.Sprintf("\nreturn await testWindow(%t)", fresh)
	}
	mygo.SetFrontend(dist)
	prepareDesktop(app)
	if runtime.GOOS == "darwin" {
		mygo.App.SetActivationPolicy(mygo.ActivationPolicyAccessory)
	}
	result := make(chan error, 1)
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	mygo.App.WhenReady(func() {
		if runtime.GOOS == "darwin" {
			checkChineseMenu()
		} else if !mygo.WebViewAvailable() {
			panic("WebView2 Runtime unavailable")
		}
		options := mygo.PageOptions{Session: mygo.NewEphemeralSession()}
		if metrics {
			// Keep requestAnimationFrame active without stealing the user's focus.
			options.BackgroundThrottling = mygo.ThrottlingOff
		}
		win := mygo.NewWindow(mygo.WindowOptions{
			Width: 1280, Height: 820, UseContentSize: true,
			DisableFocus: true, IgnoreMouseEvents: true, Opacity: 0.01, DisableShadow: true,
			Page: options,
		})
		page := win.Page()
		page.OnDidFinishLoad(func() {
			go func() {
				value, err := page.EvalContext(ctx, code)
				if output, ok := value.(string); err == nil && metrics && ok && json.Valid([]byte(output)) {
					fmt.Println("METRICS", output)
				} else if err == nil && value != "passed" {
					err = fmt.Errorf("unexpected native result %v", value)
				}
				result <- err
				mygo.App.Quit()
			}()
		})
		if err := page.LoadURL("/"); err != nil {
			panic(err)
		}
	})
	go func() {
		<-ctx.Done()
		if ctx.Err() == context.DeadlineExceeded {
			mygo.App.Quit()
		}
	}()
	if err := mygo.App.Run(); err != nil {
		panic(err)
	}
	c.close()
	app.media.shutdown()
	select {
	case err := <-result:
		if err != nil {
			panic(err)
		}
	case <-ctx.Done():
		panic(ctx.Err())
	default:
		panic("native window closed without a result")
	}
	fmt.Println("PASS native MyGo window")
}

func checkChineseMenu() {
	want := map[mygo.MenuRole]string{
		mygo.RoleFileMenu: "文件", mygo.RoleEditMenu: "编辑", mygo.RoleViewMenu: "显示", mygo.RoleWindowMenu: "窗口",
		mygo.RoleAbout: "关于" + mygo.App.Name(), mygo.RoleServices: "服务", mygo.RoleQuit: "退出" + mygo.App.Name(),
		mygo.RoleReload: "重新载入",
	}
	for _, section := range mygo.App.Menu().Items() {
		for _, item := range append([]*mygo.MenuItem{section}, section.Submenu...) {
			if item.Role == mygo.RoleReload && item.Accelerator != "" {
				panic("reload shortcut should remain disabled")
			}
			if item.Label == want[item.Role] {
				delete(want, item.Role)
			}
		}
	}
	if len(want) != 0 {
		panic(fmt.Sprintf("missing Chinese menu labels: %v", want))
	}
}
