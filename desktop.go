package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// Only this explicitly typed facade is bound to the desktop. Dialogs and
// media stay in the UI process. All mutable workspace state lives in service.
type Desktop struct {
	client *localClient
	media  *Workbench
}

func (d *Desktop) invoke(op string, in desktopArgs) error {
	return d.client.call(context.Background(), op, in, nil)
}
func (d *Desktop) Library() (Workspace, error) {
	return localCall[Workspace](d.client, "library", desktopArgs{})
}
func (d *Desktop) Environment() (EnvInfo, error) {
	return localCall[EnvInfo](d.client, "environment", desktopArgs{})
}
func (d *Desktop) SaveCase(c TestCase) (TestCase, error) {
	return localCall[TestCase](d.client, "saveCase", desktopArgs{Case: c})
}
func (d *Desktop) SaveCaseWithLogin(c TestCase, change LoginChange) (TestCase, error) {
	return localCall[TestCase](d.client, "saveLogin", desktopArgs{Case: c, Login: change})
}
func (d *Desktop) DeleteCase(id string) error { return d.invoke("deleteCase", desktopArgs{ID: id}) }
func (d *Desktop) MoveCases(ids []string, projectID string) error {
	return d.invoke("moveCases", desktopArgs{IDs: ids, ID: projectID})
}
func (d *Desktop) SaveProject(p Project, wrapID string) (Project, error) {
	return localCall[Project](d.client, "saveProject", desktopArgs{Project: p, ID: wrapID})
}
func (d *Desktop) DeleteProject(id string) error {
	return d.invoke("deleteProject", desktopArgs{ID: id})
}
func (d *Desktop) SaveProvider(p Provider, key string) (Provider, error) {
	return localCall[Provider](d.client, "saveProvider", desktopArgs{Provider: p, Key: key})
}
func (d *Desktop) DeleteProvider(id string) error {
	return d.invoke("deleteProvider", desktopArgs{ID: id})
}
func (d *Desktop) SelectModel(ref string) error { return d.invoke("selectModel", desktopArgs{ID: ref}) }
func (d *Desktop) FetchModels(ctx context.Context, p Provider, key string) ([]string, error) {
	var out []string
	err := d.client.call(ctx, "fetch", desktopArgs{Provider: p, Key: key}, &out)
	return out, err
}
func (d *Desktop) DetectProtocol(ctx context.Context, p Provider, key, modelID string) ([]Check, error) {
	var out []Check
	err := d.client.call(ctx, "detect", desktopArgs{Provider: p, Key: key, ID: modelID}, &out)
	return out, err
}
func (d *Desktop) CheckModel(ctx context.Context, p Provider, key string, m Model) ([]Check, error) {
	var out []Check
	err := d.client.call(ctx, "check", desktopArgs{Provider: p, Key: key, Model: m}, &out)
	return out, err
}
func (d *Desktop) CheckEnvironment(ctx context.Context) ([]Check, error) {
	var out []Check
	err := d.client.call(ctx, "checkEnvironment", desktopArgs{}, &out)
	return out, err
}
func (d *Desktop) Current() (*Run, error) { return localCall[*Run](d.client, "current", desktopArgs{}) }
func (d *Desktop) Board() (TaskBoard, error) {
	return localCall[TaskBoard](d.client, "board", desktopArgs{})
}
func (d *Desktop) History() ([]Run, error) {
	return localCall[[]Run](d.client, "history", desktopArgs{})
}
func (d *Desktop) Search(query SearchQuery) (SearchPage, error) {
	page, err := localCall[SearchPage](d.client, "search", desktopArgs{Search: query})
	if !errors.Is(err, errServiceUpgrade) || d.media == nil {
		return page, err
	}
	// The original desktop service already exposes these snapshots. Keep the
	// search UI usable during an upgrade without restarting an active batch.
	board, err := d.Board()
	if err != nil {
		return page, err
	}
	s, err := d.Library()
	if err != nil {
		return page, err
	}
	if query.Kind == "" || query.Kind == "draft" {
		s.Drafts, err = d.Drafts()
		if err != nil {
			return page, err
		}
	}
	return d.media.searchIn(query, false, s, board.Revision, board.Active)
}
func (d *Desktop) Start(ids []string, browser string, smoke bool, workers int) (Run, error) {
	return localCall[Run](d.client, "start", desktopArgs{Options: launchOptions{IDs: ids, Browser: browser, Smoke: smoke, Workers: workers, Source: "desktop"}})
}
func (d *Desktop) StopRun(id string) error { return d.invoke("stop", desktopArgs{ID: id}) }
func (d *Desktop) RetryFailed(id string) (Run, error) {
	return localCall[Run](d.client, "retry", desktopArgs{ID: id})
}
func (d *Desktop) Diagnose(id, baseID string) ([]Finding, error) {
	return localCall[[]Finding](d.client, "diagnose", desktopArgs{ID: id, BaseID: baseID})
}
func (d *Desktop) Drafts() ([]Draft, error) {
	return localCall[[]Draft](d.client, "drafts", desktopArgs{})
}
func (d *Desktop) Review(items []ReviewItem, action string) error {
	return d.invoke("review", desktopArgs{Review: items, Action: action})
}
func (d *Desktop) InitializeLimit(workers int) error {
	return d.invoke("initialize", desktopArgs{Settings: AgentSettings{Workers: workers}})
}
func (d *Desktop) Configure(settings AgentSettings) error {
	return d.invoke("configure", desktopArgs{Settings: settings})
}
func (d *Desktop) Audit() ([]AuditEntry, error) {
	return localCall[[]AuditEntry](d.client, "audit", desktopArgs{})
}
func (d *Desktop) ExportYAML(name, source string) (bool, error) {
	return d.media.ExportYAML(name, source)
}
func (d *Desktop) MediaURL(id, kind string, index int) (string, error) {
	return d.media.MediaURL(id, kind, index)
}
func (d *Desktop) Screenshot(id string, index int) (string, error) {
	return d.media.Screenshot(id, index)
}
func (d *Desktop) FrameImage(id, image string) (string, error) { return d.media.FrameImage(id, image) }
func (d *Desktop) Replay(ctx context.Context, id string) ([]Frame, error) {
	return d.media.Replay(ctx, id)
}
func (d *Desktop) GeneratedScript(ctx context.Context, id string, index int) (string, error) {
	return d.media.GeneratedScript(ctx, id, index)
}

type Setup struct {
	Codex  string `json:"codex"`
	Claude string `json:"claude"`
	MCP    string `json:"mcp"`
	CLI    string `json:"cli"`
}

func quoteShell(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'" }
func (d *Desktop) Setup() (Setup, error) {
	exe, err := os.Executable()
	if err != nil {
		return Setup{}, err
	}
	entry := map[string]any{"command": exe, "args": []string{"mcp"}}
	prefix := ""
	if os.Getenv("MIDSCENE_WORKBENCH_HOME") != "" {
		entry["env"] = map[string]string{"MIDSCENE_WORKBENCH_HOME": d.client.home}
		prefix = "MIDSCENE_WORKBENCH_HOME=" + quoteShell(d.client.home) + " "
	}
	data, err := json.MarshalIndent(map[string]any{"mcpServers": map[string]any{"midscene": entry}}, "", "  ")
	if err != nil {
		return Setup{}, err
	}
	command := quoteShell(exe) + " mcp"
	if prefix != "" {
		command = "/usr/bin/env " + prefix + command
	}
	return Setup{Codex: "codex mcp add midscene -- " + command, Claude: "claude mcp add --transport stdio midscene -- " + command, MCP: string(data), CLI: "cd " + quoteShell(filepath.Clean(d.client.root)) + " && " + prefix + "pnpm agent doctor --json"}, nil
}
