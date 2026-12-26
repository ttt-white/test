package main

import (
	"errors"
	"fmt"
	"slices"
	"testing"
)

func TestProjectTree(t *testing.T) {
	w := newTestApp(t)
	old := w.Library()
	if len(old.Projects) != 1 || len(old.Cases) != 5 || old.Cases[0].ProjectID != old.Projects[0].ID {
		t.Fatal("missing default group")
	}
	root, err := w.SaveProject(Project{Name: "  Web  "}, "")
	if err != nil || root.Name != "Web" {
		t.Fatal("create project", err)
	}
	if _, err = w.SaveProject(Project{Name: "web"}, ""); err == nil {
		t.Fatal("duplicate sibling")
	}
	group, err := w.SaveProject(Project{Name: "授权", ParentID: root.ID}, "")
	if err != nil {
		t.Fatal(err)
	}
	wrapped, err := w.SaveProject(Project{Name: "账户"}, group.ID)
	if err != nil || wrapped.ParentID != root.ID {
		t.Fatal("insert parent", err)
	}
	state := w.Library()
	if state.Projects[state.projectIndex(group.ID)].ParentID != wrapped.ID {
		t.Fatal("child lost")
	}
	leaf := group
	for i := 0; i < 12; i++ {
		leaf, err = w.SaveProject(Project{Name: fmt.Sprint("层级 ", i), ParentID: leaf.ID}, "")
		if err != nil {
			t.Fatal(err)
		}
	}
	if err = w.DeleteProject(root.ID); err == nil {
		t.Fatal("deleted non-empty parent")
	}
	root.ParentID = leaf.ID
	if _, err = w.SaveProject(root, ""); err == nil {
		t.Fatal("accepted cycle")
	}
	root.ParentID = "not-here"
	if _, err = w.SaveProject(root, ""); !errors.Is(err, errNoProject) {
		t.Fatal("missing parent", err)
	}
	stale := old.Cases[0]
	stale.ProjectID = "not-here"
	if _, err = w.SaveCase(stale); !errors.Is(err, errNoProject) {
		t.Fatal("invalid group on case", err)
	}
	login, err := w.SaveCaseWithLogin(old.Cases[0], changeFor(old.Cases[0].URL))
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{login.ID, old.Cases[1].ID}
	if err = w.MoveCases(append(slices.Clone(ids), "bad"), leaf.ID); err == nil || w.Library().Cases[0] != login {
		t.Fatal("partial move")
	}
	if err = w.MoveCases(ids, leaf.ID); err != nil {
		t.Fatal(err)
	}
	if err = w.DeleteProject(leaf.ID); err == nil {
		t.Fatal("deleted group with cases")
	}
	if len(old.Projects) != 1 || old.Cases[0].HasLogin {
		t.Fatal("mutated input snapshot")
	}
	leaf.Name = "新的名字"
	leaf.ParentID = ""
	if _, err = w.SaveProject(leaf, ""); err != nil {
		t.Fatal(err)
	}
	reloaded, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	state = reloaded.Library()
	if state.Projects[state.projectIndex(leaf.ID)] != leaf || state.Cases[0].ProjectID != leaf.ID || state.Cases[1].ProjectID != leaf.ID || !state.Cases[0].HasLogin || reloaded.loginKey(state.Cases[0]) != w.loginKey(login) {
		t.Fatal("lost moved data")
	}
	if err = w.MoveCases(ids, ""); err != nil {
		t.Fatal(err)
	}
	if err = w.DeleteProject(leaf.ID); err != nil {
		t.Fatal(err)
	}
	assertNoLogin(t, w)
}

func TestLegacyWorkspaceGrouping(t *testing.T) {
	w := newTestApp(t)
	prev := w.Library()
	prev.Projects = nil
	for i := range prev.Cases {
		prev.Cases[i].ProjectID = ""
	}
	if err := writeJSON(w.path(), prev); err != nil {
		t.Fatal(err)
	}
	app, err := newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	s := app.Library()
	if len(s.Projects) != 1 || s.Cases[3].ID != prev.Cases[3].ID || s.Cases[3].ProjectID != "default" {
		t.Fatal("migration")
	}
	ids := make([]string, 0, len(s.Cases))
	for _, c := range s.Cases {
		ids = append(ids, c.ID)
	}
	if err = app.MoveCases(ids, ""); err != nil {
		t.Fatal(err)
	}
	if err = app.DeleteProject("default"); err != nil {
		t.Fatal(err)
	}
	app, err = newWorkbench(w.root, w.home, w.store)
	if err != nil {
		t.Fatal(err)
	}
	if len(app.Library().Projects) != 0 || app.Library().Cases[3].ProjectID != "" {
		t.Fatal("deleted default group resurrected")
	}
}
