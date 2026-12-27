package main

import (
	"fmt"
	"log"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
	_ "github.com/egoist/mygo/locales/zh-Hans"
)

const appName = "TestWing"

// A portable build keeps its signed runner scripts next to the app resources. A
// source checkout remains the fallback for development and standard builds.
func packagedRuntime(exe string) string {
	if filepath.Base(filepath.Dir(exe)) != "MacOS" {
		return ""
	}
	dir := filepath.Join(filepath.Dir(exe), "..", "Resources", "runner")
	if fileExists(filepath.Join(dir, "runtime", "manifest.json")) && fileExists(filepath.Join(dir, "e2e", "playwright.config.ts")) {
		return dir
	}
	return ""
}

// A development or local build bundle may be launched outside a shell.
func projectRoot() string {
	exe, _ := os.Executable()
	if root := packagedRuntime(exe); root != "" {
		return root
	}
	cwd, _ := os.Getwd()
	for _, path := range []string{filepath.Dir(exe), cwd} {
		for dir := path; dir != "" && dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
			if _, err := os.Stat(filepath.Join(dir, "e2e", "playwright.config.ts")); err == nil {
				return dir
			}
		}
	}
	return cwd
}

// On macOS the View menu handles Cmd+R before the page receives keydown.
func disableReloadShortcut(menu *mygo.Menu) {
	if menu == nil {
		return
	}
	for _, section := range menu.Items() {
		for _, item := range section.Submenu {
			if item.Role == mygo.RoleReload {
				item.SetAccelerator("")
			}
		}
	}
}

func prepareDesktop(app *Desktop) {
	// MyGo resolves the standard menu roles and dialog prompts before WhenReady.
	mygo.App.SetLanguages("zh-Hans")
	mygo.BindAs("Workbench", app)
	mygo.App.WhenReady(func() { disableReloadShortcut(mygo.App.Menu()) })
}

func main() {
	home := os.Getenv("MIDSCENE_WORKBENCH_HOME")
	if home == "" {
		root, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		home = filepath.Join(root, "Midscene Workbench")
	}
	home, err := filepath.Abs(home)
	if err != nil {
		log.Fatal(err)
	}
	root := projectRoot()
	client := &localClient{root: root, home: home}
	defer client.close()
	app := &Desktop{client: client, media: &Workbench{root: root, home: home}}
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "workbench-service":
			if err := runService(root, home, mygo.Secrets.Service("com.midscene.workbench.local")); err != nil {
				log.Fatal(err)
			}
			return
		case "agent":
			code := agentCLI(client, os.Args[2:], os.Stdout, os.Stderr)
			client.close()
			os.Exit(code)
		case "mcp":
			if err := serveMCP(client); err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(2)
			}
			return
		case "e2e":
			if err := app.cli(os.Args[2:]); err != nil {
				fmt.Fprintln(os.Stderr, err)
				if errorCode(err) == 6 {
					client.close()
					os.Exit(6)
				}
				os.Exit(1)
			}
			return
		}
	}
	prepareDesktop(app)
	mygo.App.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{
			Title: appName + " 测翼 · 自动化测试工作台", Width: 1280, Height: 820, MinWidth: 360, MinHeight: 480,
			StateKey: "workbench", URL: "/",
		})
		// Also cover the sandboxed replay frame, whose events don't reach the page.
		win.Page().OnContextMenu(func(e *mygo.ContextMenuEvent) { e.PreventDefault() })
	})
	mygo.App.OnQuit(func() { app.closeCaptures(); client.close(); app.media.shutdown() })
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
