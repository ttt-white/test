package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/ebitengine/purego/cstrings"
	"github.com/ebitengine/purego/objc"
)

// No permission prompt and no inspection of other processes.
func TestComputerMacBindings(t *testing.T) {
	a, err := macAccess()
	if err != nil {
		t.Fatal(err)
	}
	defer macPool()()
	if got := cstrings.NSStringToString(macString("测试文字")); got != "测试文字" {
		t.Fatal(got)
	}
	n := objc.ID(objc.GetClass("NSNumber")).Send(objc.RegisterName("numberWithDouble:"), 0.18)
	if got := objc.Send[float64](n, objc.RegisterName("doubleValue")); got != 0.18 {
		t.Fatalf("number %v", got)
	}
	ref := a.app(int32(os.Getpid()))
	if ref == 0 {
		t.Fatal("no AX application")
	}
	defer a.release(ref)
	var pid int32
	if a.typeOf(ref) != a.elementType() || a.pidOf(ref, &pid) != 0 || int(pid) != os.Getpid() {
		t.Fatal("unexpected accessibility target")
	}
	if !a.trusted() {
		if _, err := computerChoices(); err == nil {
			t.Fatal("must not inspect without permission")
		}
		t.Log("permission unavailable, access blocked without prompting")
	} else {
		t.Log("permission available for local fixture")
	}
}

func startComputerFixture(t *testing.T) string {
	t.Helper()
	if os.Getenv("WORKBENCH_COMPUTER_FIXTURE") != "1" {
		t.Skip("opt-in macOS window")
	}
	a, err := macAccess()
	if err != nil {
		t.Fatal(err)
	}
	if !a.trusted() {
		t.Skip("requires existing accessibility permission")
	}
	appName := "WorkbenchAXFixture" + strconv.Itoa(os.Getpid())
	bin := filepath.Join(t.TempDir(), appName+".app", "Contents", "MacOS", appName)
	if err := os.MkdirAll(filepath.Dir(bin), 0700); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.CommandContext(t.Context(), "xcrun", "swiftc", "testdata/computer.swift", "-o", bin).CombinedOutput(); err != nil {
		t.Fatalf("build %s: %v", out, err)
	}
	info := "<plist version=\"1.0\"><dict><key>CFBundleName</key><string>" + appName + "</string><key>CFBundleExecutable</key><string>" + appName + "</string><key>CFBundleIdentifier</key><string>test.workbench." + appName + "</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>"
	if err := os.WriteFile(filepath.Join(filepath.Dir(bin), "..", "Info.plist"), []byte(info), 0600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(t.Context(), bin)
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	time.Sleep(850 * time.Millisecond)
	return appName
}

func checkComputerWindow(t *testing.T, appName string) {
	d := &Desktop{}
	defer d.ComputerClose("")
	var appID string
	var err error
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end) && appID == ""; {
		apps, err := d.ComputerApps()
		if err != nil {
			t.Fatal(err)
		}
		for _, app := range apps {
			if app.Name == appName {
				appID = app.ID
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	if appID == "" {
		t.Fatal("test app not found")
	}
	var v ComputerView
	for end := time.Now().Add(4 * time.Second); time.Now().Before(end); {
		v, err = d.ComputerRead(t.Context(), appID)
		if err == nil && len(v.Controls) > 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if err != nil || v.Window != "工作台专用测试窗口" {
		t.Fatalf("fixture window missing: %v", err)
	}
	act := func(name, action, value string) {
		t.Helper()
		i := slices.IndexFunc(v.Controls, func(c ComputerControl) bool { return c.Name == name })
		if i < 0 {
			t.Fatalf("missing %s in %+v", name, v.Controls)
		}
		if err := d.ComputerAct(t.Context(), v.ID, i, action, value); err != nil {
			t.Fatalf("%s %s: %v", action, name, err)
		}
		if err := d.ComputerAct(t.Context(), v.ID, i, action, value); err == nil {
			t.Fatal("reused view")
		}
		time.Sleep(220 * time.Millisecond)
		v, err = d.ComputerRead(t.Context(), appID)
		if action != "press" || name != "切换窗口" {
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, c := range v.Controls {
		if strings.Contains(c.Name, "PRIVATE_") || strings.Contains(c.Name, "NEVER_") || strings.Contains(c.Name, "DO_NOT_") {
			t.Fatal("field contents or secure control exposed")
		}
	}
	act("测试名称", "fill", "样例")
	act("纵向滚动条", "down", "")
	act("纵向滚动条", "up", "")
	act("纵向滚动条", "down", "")
	act("横向滚动条", "right", "")
	act("横向滚动条", "left", "")
	act("横向滚动条", "right", "")
	act("提交测试", "press", "")
	act("操作通过", "check", "")
	act("切换窗口", "press", "")
	if err == nil {
		t.Fatal("followed target into a different window")
	}
}

// Keep every other application out of the disposable test bridge.
type computerFixtureDesktop struct {
	*Desktop
	name string
}

func (d computerFixtureDesktop) Environment() (EnvInfo, error) { return EnvInfo{}, nil }
func (d computerFixtureDesktop) ComputerApps() ([]ComputerApp, error) {
	apps, err := d.Desktop.ComputerApps()
	if err != nil {
		return nil, err
	}
	var result []ComputerApp
	for _, app := range apps {
		if app.Name == d.name {
			result = append(result, ComputerApp{ID: app.ID, Name: "本机测试应用"})
		} else {
			d.computer.mu.Lock()
			delete(d.computer.apps, app.ID)
			d.computer.mu.Unlock()
		}
	}
	return result, nil
}
func (d computerFixtureDesktop) ComputerClose(id string) error {
	d.Desktop.ComputerClose(id)
	return nil
}
func (d computerFixtureDesktop) ComputerRead(id string) (ComputerView, error) {
	return d.Desktop.ComputerRead(context.Background(), id)
}
func (d computerFixtureDesktop) ComputerAct(id string, index int, action, value string) error {
	return d.Desktop.ComputerAct(context.Background(), id, index, action, value)
}
func TestComputerWorkbenchUI(t *testing.T) {
	name := startComputerFixture(t)
	t.Run("interface", func(t *testing.T) { checkComputerUI(t, name) })
	t.Run("window", func(t *testing.T) { checkComputerWindow(t, name) })
}

func checkComputerUI(t *testing.T, name string) {
	w := newTestApp(t)
	d := &Desktop{client: &localClient{direct: w}, media: w}
	defer d.ComputerClose("")
	runAPIUI(t, computerFixtureDesktop{d, name}, "http://127.0.0.1", "computer")
	if recent, err := w.History(); err != nil || len(recent) != 0 {
		t.Fatal("native controls must not be saved as web cases", err)
	}
}
