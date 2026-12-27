//go:build mygo_updates

package main

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

// Only the isolated test executable includes this source. The public build
// always uses its embedded GitHub feed and checks the same signatures.
type localRelease struct {
	dir      string
	fallback bool
	files    []string
}

func (r *localRelease) Manifest(context.Context, bool) (io.ReadCloser, error) {
	return os.Open(filepath.Join(r.dir, "update-darwin-"+runtime.GOARCH+".json"))
}

func (r *localRelease) Open(_ context.Context, url string) (io.ReadCloser, error) {
	name := filepath.Base(url)
	r.files = append(r.files, name)
	if r.fallback && strings.HasSuffix(name, ".delta") {
		return nil, os.ErrNotExist
	}
	return os.Open(filepath.Join(r.dir, name))
}

func TestIsolatedUpgrade(t *testing.T) {
	want := os.Getenv("TEST_UPGRADE_VERSION")
	if want == "" {
		t.Skip("use pnpm verify:update")
	}
	home := os.Getenv("HOME")
	exe, err := os.Executable()
	if err != nil || !strings.HasPrefix(filepath.Base(home), "workbench-upgrade-") || exe != filepath.Join(home, appName+".app", "Contents", "MacOS", "verify-update") {
		t.Fatal("expected a disposable copy of the old app")
	}
	mode := os.Getenv("TEST_UPGRADE_MODE")
	src := &localRelease{dir: os.Getenv("TEST_UPGRADE_DIR"), fallback: mode == "fallback"}
	if mode != "live" {
		mygo.Updater.SetSource(src)
		defer mygo.Updater.SetSource(nil)
	}
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}, media: w}
	if mode != "live" {
		from := mygo.App.Version()
		for _, current := range []string{want, want + ".1"} {
			mygo.App.SetVersion(current)
			if s := d.CheckAppUpdate(t.Context()); s.Status != "current" {
				t.Fatalf("offered a redundant update or downgrade: %+v", s)
			}
		}
		mygo.App.SetVersion(from)
	}
	offer := d.CheckAppUpdate(t.Context())
	if offer.Status != "available" || offer.Current != os.Getenv("TEST_UPGRADE_FROM") || offer.Version != want || offer.Notes != os.Getenv("TEST_UPGRADE_NOTES") || len(src.files) != 0 {
		t.Fatalf("unexpected update offer: %+v", offer)
	}
	ready, err := d.InstallAppUpdate(t.Context(), offer.Version)
	if err != nil || ready.Status != "ready" || ready.Progress != 100 || d.CheckAppUpdate(t.Context()) != ready {
		t.Fatalf("installation: %+v, %v", ready, err)
	}
	if mode != "live" {
		files := strings.Join(src.files, ",")
		switch mode {
		case "delta":
			if len(src.files) != 1 || !strings.HasSuffix(files, ".delta") {
				t.Fatal(files)
			}
		case "fallback":
			if len(src.files) != 2 || !strings.HasSuffix(src.files[0], ".delta") || !strings.HasSuffix(src.files[1], ".tar.gz") {
				t.Fatal(files)
			}
		case "archive":
			if len(src.files) != 1 || !strings.HasSuffix(files, ".tar.gz") {
				t.Fatal(files)
			}
		default:
			t.Fatal(mode)
		}
		t.Log(files)
	}
}
