package main

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

func TestAppUpdateCheck(t *testing.T) {
	var d Desktop
	if s := d.AppUpdateStatus(); s.Status != "idle" {
		t.Fatal(s)
	}
	if err := d.RestartAfterUpdate(); err == nil {
		t.Fatal("restarted without installation")
	}
	ctx := t.Context()
	for _, tc := range []struct {
		up     *mygo.Update
		err    error
		status string
	}{
		{nil, nil, "current"},
		{nil, mygo.ErrUpdatesDisabled, "disabled"},
		{&mygo.Update{Version: "1.2.0", Notes: "### 新增\n\n- 支持更新。"}, nil, "available"},
		{nil, errors.New("private test detail"), "error"},
	} {
		s := d.updates.check(ctx, "1.0.0", func(ctx context.Context) (*mygo.Update, error) {
			if _, ok := ctx.Deadline(); !ok {
				t.Fatal("unbounded check")
			}
			if d.AppUpdateStatus().Status != "checking" {
				t.Fatal("not checking")
			}
			return tc.up, tc.err
		})
		if s.Status != tc.status || s.Current != "1.0.0" || strings.Contains(s.Message, "private test detail") {
			t.Fatal(s)
		}
		if tc.up != nil && (s.Version != tc.up.Version || s.Notes != tc.up.Notes) {
			t.Fatal(s)
		}
	}
	if _, err := d.updates.apply(ctx, "1.2.0"); err == nil {
		t.Fatal("stale offer accepted")
	}
}

func TestAppUpdateInstall(t *testing.T) {
	w := newTestApp(t)
	d := Desktop{client: &localClient{direct: w}, media: w}
	u := &d.updates
	ctx := t.Context()
	u.state = AppUpdate{Current: "1.0.0", Status: "available", Version: "1.1.0", Notes: "修复"}
	calls := 0
	u.install = func(ctx context.Context, progress func(int64, int64)) error {
		calls++
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("unbounded download")
		}
		if calls == 1 {
			return os.ErrPermission
		}
		progress(12, 24)
		if got := d.AppUpdateStatus(); got.Status != "installing" || got.Progress != 50 {
			t.Fatal(got)
		}
		if _, err := u.apply(ctx, "1.1.0"); err == nil {
			t.Fatal("overlapping installation")
		}
		if d.CheckAppUpdate(ctx).Status != "installing" {
			t.Fatal("check replaced installing state")
		}
		progress(25, 25)
		return nil
	}
	if _, err := d.InstallAppUpdate(ctx, "2.0.0"); err == nil {
		t.Fatal("accepted unconfirmed version")
	}
	lock, err := w.runtimeLease(false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.InstallAppUpdate(ctx, "1.1.0"); err == nil || calls != 0 {
		t.Fatal("ignored runtime lock")
	}
	lock.Close()
	s, err := d.InstallAppUpdate(ctx, "1.1.0")
	if err != nil || s.Status != "available" || !strings.Contains(s.Message, "权限") {
		t.Fatal(s, err)
	}
	s, err = d.InstallAppUpdate(ctx, "1.1.0")
	if err != nil || s.Status != "ready" || s.Progress != 100 || s.Message != "" || calls != 2 {
		t.Fatal(s, err)
	}
	if got := d.CheckAppUpdate(ctx); got != s {
		t.Fatal("pending restart lost", got)
	}
	if _, err := d.InstallAppUpdate(ctx, "1.1.0"); err == nil {
		t.Fatal("repeated install")
	}
}

func TestAppUpdateParallelChecks(t *testing.T) {
	var d Desktop
	started, finish, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		d.updates.check(t.Context(), "1.2.0", func(context.Context) (*mygo.Update, error) {
			close(started)
			<-finish
			return nil, nil
		})
	}()
	<-started
	state := d.CheckAppUpdate(t.Context())
	close(finish)
	<-done
	if state.Status != "checking" || d.AppUpdateStatus().Status != "current" {
		t.Fatal(state)
	}
}
