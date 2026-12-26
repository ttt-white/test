package main

import (
	"fmt"
	"log"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
)

// A development or local build bundle may be launched outside a shell.
func projectRoot() string {
	exe, _ := os.Executable()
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
	app, err := newWorkbench(projectRoot(), home, mygo.Secrets.Service("com.midscene.workbench.local"))
	if err != nil {
		log.Fatal(err)
	}
	if len(os.Args) > 1 && os.Args[1] == "e2e" {
		if err := app.cli(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	mygo.Bind(app)
	mygo.App.WhenReady(func() {
		window := mygo.NewWindow(mygo.WindowOptions{
			Title: "Midscene 工作台", Width: 1280, Height: 820, MinWidth: 360, MinHeight: 480,
			StateKey: "workbench", URL: "/",
		})
		window.OnClosed(func() { app.Stop() })
	})
	mygo.App.OnQuit(app.shutdown)
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
