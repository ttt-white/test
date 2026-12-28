package main

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
)

type testComputerWindow struct {
	view    ComputerView
	actions int
	closed  bool
}

func (w *testComputerWindow) read(ctx context.Context) (ComputerView, error) {
	return w.view, ctx.Err()
}
func (w *testComputerWindow) act(ctx context.Context, _ int, _, _ string) error {
	w.actions++
	return ctx.Err()
}
func (w *testComputerWindow) close() { w.closed = true }

func TestComputerSession(t *testing.T) {
	one := &testComputerWindow{view: ComputerView{Controls: []ComputerControl{{Name: "确定", Kind: "press"}, {Name: "名称", Kind: "fill"}, {Name: "纵向滚动条", Kind: "vertical"}}}}
	two := &testComputerWindow{view: ComputerView{Controls: []ComputerControl{{Name: "同名", Kind: "press"}, {Name: "同名", Kind: "press"}}}}
	d := &Desktop{}
	d.computer.apps = map[string]computerChoice{
		"one": {open: func() (computerWindow, error) { return one, nil }},
		"two": {open: func() (computerWindow, error) { return two, nil }},
	}
	ctx := t.Context()
	if _, err := d.ComputerRead(ctx, "missing"); !errors.Is(err, errWindowChanged) {
		t.Fatal(err)
	}
	read := func(id string) ComputerView {
		v, err := d.ComputerRead(ctx, id)
		if err != nil || v.ID == "" {
			t.Fatal(v, err)
		}
		return v
	}
	old := read("one")
	view := read("one")
	reject := func(id string, index int, op, val string) {
		t.Helper()
		if err := d.ComputerAct(ctx, id, index, op, val); err == nil {
			t.Fatal("unexpected action", op, index)
		}
	}
	reject(old.ID, 0, "press", "")
	reject(view.ID, -1, "press", "")
	reject(view.ID, 3, "press", "")
	reject(view.ID, 0, "fill", "内容")
	reject(view.ID, 1, "fill", strings.Repeat("a", 4097))
	reject(view.ID, 1, "fill", "invalid\x00")
	reject(view.ID, 1, "fill", "\xff")
	reject(view.ID, 2, "left", "")
	reject(view.ID, 2, "down", "anything")
	reject(view.ID, 0, "unknown", "")
	canceled, stop := context.WithCancel(ctx)
	stop()
	if err := d.ComputerAct(canceled, view.ID, 0, "press", ""); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if one.actions != 0 {
		t.Fatal("invalid operation sent to application")
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() { _ = d.ComputerAct(ctx, view.ID, 0, "press", "") })
	}
	wg.Wait()
	if one.actions != 1 {
		t.Fatal("duplicate operation sent to application")
	}
	view = read("one")
	now := read("two")
	if !one.closed {
		t.Fatal("previous window not released")
	}
	reject(view.ID, 0, "press", "")
	reject(now.ID, 0, "press", "")
	two.view.Controls = two.view.Controls[:1]
	two.view.Truncated = true
	now = read("two")
	reject(now.ID, 0, "press", "")
	if two.actions != 0 {
		t.Fatal("ambiguous or partial view was actionable")
	}
	d.ComputerClose("one")
	if err := d.ComputerAct(ctx, now.ID, 0, "check", ""); err != nil {
		t.Fatal("stale close canceled a different application", err)
	}
	now = read("two")
	d.ComputerClose("two")
	if !two.closed {
		t.Fatal("window not released")
	}
	reject(now.ID, 0, "check", "")
	d.ComputerClose("")
	if _, err := d.ComputerRead(ctx, "one"); !errors.Is(err, errWindowChanged) {
		t.Fatal("session still active")
	}
}
