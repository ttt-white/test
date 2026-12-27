package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReplayMedia(t *testing.T) {
	w := newTestApp(t)
	id := "test-run"
	dir := filepath.Join(w.home, "runs", id)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	html := "<!DOCTYPE html><html><head></head><body>原始报告</body></html>"
	for name, body := range map[string]string{"case-1.mp4": "0123456789", "midscene.html": html, "result.json": "private"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	url, err := w.MediaURL(id, "video", 1)
	if err != nil {
		t.Fatal(err)
	}
	fetch := func(url, host, byteRange string) (int, http.Header, string) {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), "GET", url, nil)
		if err != nil {
			t.Fatal(err)
		}
		if host != "" {
			req.Host = host
		}
		if byteRange != "" {
			req.Header.Set("Range", byteRange)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		return res.StatusCode, res.Header, string(data)
	}
	status, h, data := fetch(url, "", "bytes=3-6")
	if status != 206 || data != "3456" || h.Get("Content-Range") != "bytes 3-6/10" || h.Get("Content-Type") != "video/mp4" {
		t.Fatal("seeking failed", status, data, h)
	}
	if status, _, _ := fetch(url, "example.invalid", ""); status != 404 {
		t.Error("wrong host accepted")
	}
	for _, invalid := range []string{strings.Replace(url, "/video/", "/result.json/", 1), strings.Replace(url, "/video/1", "/video/2", 1), strings.Replace(url, "/video/1", "/screenshot/1", 1), strings.Replace(url, "/video/1", "/report/1", 1)} {
		if code, _, _ := fetch(invalid, "", ""); code != 404 {
			t.Error("unexpected access", code)
		}
	}
	if _, err := w.MediaURL(id, "report", 0); err == nil {
		t.Error("unsupported resource exposed")
	}
	if err := os.Symlink(filepath.Join(dir, "result.json"), filepath.Join(dir, "case-0.mp4")); err != nil {
		t.Fatal(err)
	}
	if _, err := w.MediaURL(id, "video", 0); err == nil {
		t.Error("symlink accepted")
	}
	replay, err := w.MediaURL(id, "replay", -1)
	if err != nil {
		t.Fatal(err)
	}
	status, h, data = fetch(replay, "", "")
	if status != 200 || !strings.Contains(data, "原始报告") || !strings.Contains(data, "midscene:ready") || !strings.Contains(h.Get("Content-Security-Policy"), "sandbox allow-scripts") || strings.Contains(h.Get("Content-Security-Policy"), "allow-same-origin") {
		t.Error("isolated viewer unavailable")
	}
	b, err := os.ReadFile(filepath.Join(dir, "midscene.html"))
	if err != nil || string(b) != html {
		t.Error("source report was modified")
	}
}
