package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Exercise the real management scripts against a local CLI double. Simulate
// takeover and creation failures without touching any personal browser space.
func TestEgoSpaceLifecycle(t *testing.T) {
	const cli = `#!/usr/bin/env node
const fs = require('node:fs');
const state = __dirname + '/state';
const scenario = process.env.TEST_EGO_SCENARIO;
const list = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state)) : [];
async function createTaskSpace(name) {
  const id = list.length + 1;
  list.push({ id, name, ownership: 'agent' });
  fs.writeFileSync(state, JSON.stringify(list));
  if (scenario === 'partial' && id === 3) throw Error('name already in use');
  if (scenario === 'cancel' && id === 2) {
    while (!fs.existsSync(__dirname + '/resume')) await new Promise(resolve => setTimeout(resolve, 10));
  }
  return { spaceId: id };
}
async function listTaskSpaces() {
  if (scenario === 'cancel') {
    list[1].ownership = 'agentDelegatedToUser';
    list[2].id = 300; // An unrelated replacement with the same name.
  }
  return list;
}
async function useTaskSpace(id) {
  fs.appendFileSync(__dirname + '/touched', id + ',');
  return { name: list.find(s => s.id === id).name, async finish() {
    if (scenario === 'cleanup' && id === 2) throw Error('unavailable');
  }};
}
const run = Object.getPrototypeOf(async function(){}).constructor;
new run('createTaskSpace', 'listTaskSpaces', 'useTaskSpace', fs.readFileSync(0, 'utf8'))(createTaskSpace, listTaskSpaces, useTaskSpace);
`
	for _, scenario := range []string{"partial", "cancel", "cleanup"} {
		t.Run(scenario, func(t *testing.T) {
			dir := t.TempDir()
			w := newTestApp(t)
			script := "ego-browser"
			if runtime.GOOS == "windows" {
				// The CLI is invoked with "nodejs" as its first argument. A copy of
				// node.exe will run that file in our isolated working directory.
				binary, err := os.ReadFile(nodeBinary())
				if err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(filepath.Join(dir, "ego-browser.exe"), binary, 0700); err != nil {
					t.Fatal(err)
				}
				script = "nodejs"
				t.Chdir(dir)
			}
			if err := os.WriteFile(filepath.Join(dir, script), []byte(cli), 0700); err != nil {
				t.Fatal(err)
			}
			t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
			t.Setenv("TEST_EGO_SCENARIO", scenario)
			var ids []string
			for _, c := range w.state.Cases[:4] {
				ids = append(ids, c.ID)
			}
			for i := range w.state.Cases {
				w.state.Cases[i].Mode = "script"
			}
			if scenario == "cleanup" {
				// Fail before launching test workers with the fake CLI.
				w.root = dir
			}
			batch, err := w.launch(ids, "ego", false, 4, "no-model", nil)
			if err != nil {
				t.Fatal(err)
			}
			if scenario == "cancel" {
				waitFor(t, func() bool { return fileExists(filepath.Join(dir, "state")) })
				w.Stop()
				if err := os.WriteFile(filepath.Join(dir, "resume"), nil, 0600); err != nil {
					t.Fatal(err)
				}
			}
			waitTask(t, batch.done)
			r := w.Current()
			touched, err := os.ReadFile(filepath.Join(dir, "touched"))
			if err != nil || r.Cases[0].Started != 0 || !r.Report {
				t.Fatalf("startup failed unexpectedly: %v, %+v", err, r)
			}
			switch scenario {
			case "partial":
				if r.Status != "failed" || !strings.Contains(r.Error, "2/4") || string(touched) != "1,2," {
					t.Fatal("partial batch accessed other spaces", r, string(touched))
				}
			case "cancel":
				if r.Status != "canceled" || r.Error != "" || string(touched) != "1,4," {
					t.Fatal("startup cancellation mishandled takeover or replacement", r, string(touched))
				}
			case "cleanup":
				if r.Status != "failed" || !strings.Contains(r.Error, "空间 2 · "+r.ID) || string(touched) != "1,2,3,4," {
					t.Fatal("cleanup failure should not prevent other releases", r, string(touched))
				}
			}
		})
	}
}
