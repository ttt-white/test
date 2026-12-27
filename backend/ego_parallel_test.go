package main

import (
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Inspect the live TaskSpaces, including their current pages, independently
// of Playwright's worker count and progress messages.
func assertEgoSpaces(t *testing.T, r *Run, origin string, cases ...int) []int {
	t.Helper()
	pool := newEgoPool(r.ID, r.Workers)
	result, err := pool.round(t.Context(), `const list = await listTaskSpaces();
 const workers = [];
 for (const {name} of spaces) {
   const entry = list.find(s => s.name === name && s.ownership === 'agent');
   if (!entry) continue;
   const task = await useTaskSpace(entry.id);
   const tabs = await task.tabs();
   workers.push({id: entry.id, pages: tabs.map(({label, url}) => ({label, url}))});
 }
 console.log('WB_RESULT=' + JSON.stringify(workers));`)
	var workers []struct {
		ID    int
		Pages []struct{ Label, URL string }
	}
	if err != nil || json.Unmarshal([]byte(result), &workers) != nil || len(workers) != len(cases) {
		t.Fatalf("wanted %d distinct live spaces, got %s (%v)", len(cases), result, err)
	}
	var ids []int
	for slot, worker := range workers {
		if worker.ID <= 0 || slices.Contains(ids, worker.ID) || len(worker.Pages) != 1 || worker.Pages[0].Label != "p1" {
			t.Fatalf("invalid space %d: %+v", slot+1, worker)
		}
		ids = append(ids, worker.ID)
		step := fmt.Sprintf("ego lite · 空间 %d", slot+1)
		idx := slices.IndexFunc(cases, func(i int) bool {
			c := r.Cases[i]
			return c.Status == "running" && c.EgoSpace == slot+1 && len(c.Steps) > 0 && c.Steps[0].Text == step
		})
		if idx < 0 || worker.Pages[0].URL != fmt.Sprintf("%s/%d", origin, cases[idx]) {
			t.Fatalf("%s does not match its running case: %+v", step, worker)
		}
	}
	t.Logf("live ego lite space IDs %v, each has one p1", ids)
	return ids
}

// Hold the form submissions until all four spaces have acted. The fifth
// case can only start after a slot has been released.
func TestEgoParallelIntegration(t *testing.T) {
	if os.Getenv("WORKBENCH_EGO_INTEGRATION") != "1" {
		t.Skip("set WORKBENCH_EGO_INTEGRATION=1 to run installed ego lite")
	}
	// Grays avoid color differences between Display P3 and sRGB Macs.
	colors := []byte{32, 78, 124, 170, 216}
	for _, stop := range []bool{false, true} {
		t.Run(map[bool]string{false: "refill", true: "stop"}[stop], func(t *testing.T) {
			w := newTestApp(t)
			var active, peak, opened, submissions atomic.Int32
			failFirst := make(chan struct{})
			release := make(chan struct{})
			site := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
				i, err := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/"))
				if err != nil || i < 0 || i >= len(colors) {
					http.NotFound(out, r)
					return
				}
				if r.Method == "GET" {
					opened.Add(1)
					out.Header().Set("Content-Type", "text/html;charset=utf-8")
					fmt.Fprintf(out, `<!doctype html><title>标签 %d</title><style>body{background:rgb(%[2]d,%[2]d,%[2]d)}</style>
                        <input><button>提交</button><output></output>
                        <script>document.querySelector('button').onclick=async()=>{
                          const value=document.querySelector('input').value
                          const res=await fetch(location.pathname+'?value='+value,{method:'POST'})
                          document.querySelector('output').textContent=await res.text()
                        }</script>`, i, colors[i])
					return
				}
				if r.URL.Query().Get("value") != fmt.Sprintf("tab-%d", i) {
					t.Error("form submitted from the wrong tab", i)
					out.WriteHeader(400)
					return
				}
				submissions.Add(1)
				n := active.Add(1)
				defer active.Add(-1)
				for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
				}
				gate := release
				if i == 0 {
					gate = failFirst
				}
				select {
				case <-gate:
					fmt.Fprintf(out, "ack-%d", i)
				case <-r.Context().Done():
				case <-time.After(30 * time.Second):
					t.Error("four submissions did not overlap")
				}
			}))
			defer site.Close()
			defer w.shutdown()
			var ids []string
			for i := range colors {
				script := fmt.Sprintf(`await page.snapshot()
                    assert.equal(await page.title(), '标签 %[1]d')
                    await page.fill('input','tab-%[1]d')
                    await page.click('button')
                    await page.waitForFunction(() => !!document.querySelector('output').textContent,undefined,{timeout:30000})
                    assert.equal(await page.evaluate(()=>document.querySelector('output').textContent),'ack-%[1]d')`, i)
				if i == 0 {
					script += "\nthrow Error('预期的单条失败')"
				}
				c, err := w.SaveCase(TestCase{Name: fmt.Sprintf("并行 %d", i), Mode: "script", URL: fmt.Sprintf("%s/%d", site.URL, i), EgoScript: script})
				if err != nil {
					t.Fatal(err)
				}
				ids = append(ids, c.ID)
			}
			batch, err := w.launch(ids, "ego", false, 4, "no-model", func(msg string) { t.Log(msg) })
			if err != nil {
				t.Fatal(err)
			}
			waitFor(t, func() bool { return active.Load() == 4 || w.Current().Status != "running" })
			snapshot := w.Current()
			if active.Load() != 4 || opened.Load() != 4 || snapshot.Workers != 4 || snapshot.Cases[4].Status != "pending" {
				t.Fatalf("expected four active spaces and one queued case %+v", snapshot)
			}
			spaceIDs := assertEgoSpaces(t, snapshot, site.URL, 0, 1, 2, 3)
			if stop {
				w.Stop()
			} else {
				// The failed worker is replaced by Playwright. Its replacement
				// must reuse the free space while the other three are still busy.
				close(failFirst)
				waitFor(t, func() bool { return submissions.Load() == 5 || w.Current().Status != "running" })
				refill := w.Current()
				if active.Load() != 4 || refill.Cases[0].Status != "failed" || len(refill.Cases[4].Steps) == 0 || refill.Cases[4].Steps[0].Text != snapshot.Cases[0].Steps[0].Text {
					t.Fatalf("failed worker did not release its own space %+v", refill)
				}
				if !slices.Equal(spaceIDs, assertEgoSpaces(t, refill, site.URL, 1, 2, 3, 4)) {
					t.Fatal("refill created or replaced a space")
				}
				close(release)
			}
			waitTask(t, batch.done)
			waitFor(t, func() bool { return active.Load() == 0 })
			run := w.Current()
			t.Logf("concurrent forms %d, opened %d, submitted %d", peak.Load(), opened.Load(), submissions.Load())
			if peak.Load() != 4 || !run.Report || run.Error != "" || run.Browser != "ego" || run.Model != "" {
				t.Fatal("batch error", run)
			}
			if stop {
				if run.Status != "canceled" || opened.Load() != 4 || submissions.Load() != 4 || run.Cases[4].Started != 0 {
					t.Fatal("queued case started", run)
				}
				for _, c := range run.Cases {
					if c.Status != "canceled" {
						t.Error("expected cancellation", c)
					}
				}
			} else {
				if run.Status != "failed" || opened.Load() != 5 || submissions.Load() != 5 || !strings.Contains(run.Cases[0].Error, "预期的单条失败") {
					t.Fatal("batch did not continue", run)
				}
				for i, c := range run.Cases {
					if i > 0 && c.Status != "passed" || !c.Screenshot {
						t.Error("unexpected result", c)
						continue
					}
					if c.Video != "" && (c.VideoStarted < c.Started || c.VideoStarted > c.Started+c.Duration+1000) {
						t.Errorf("case %d has invalid recording origin %d", i, c.VideoStarted)
					}
					checkTabMedia(t, batch.dir, i, c.Video, colors[i])
				}
			}
			assertEgoClosed(t, run.ID)
		})
	}
}

// The color in the center identifies the page, including in background tabs.
func checkTabMedia(t *testing.T, dir string, i int, video string, gray byte) {
	t.Helper()
	want := [3]byte{gray, gray, gray}
	file, err := os.Open(filepath.Join(dir, shotName(i)))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	shot, err := png.Decode(file)
	if err != nil {
		t.Fatal(err)
	}
	r, g, b, _ := shot.At(shot.Bounds().Dx()/2, shot.Bounds().Dy()/2).RGBA()
	if got := [3]byte{byte(r >> 8), byte(g >> 8), byte(b >> 8)}; got != want {
		t.Errorf("case %d has wrong screenshot %v, want %v", i, got, want)
	}
	ffmpeg := ffmpegBinary()
	if ffmpeg == "" {
		return
	}
	if video != "mp4" {
		t.Errorf("case %d missing MP4", i)
		return
	}
	frame, err := exec.CommandContext(t.Context(), ffmpeg, "-v", "error", "-i", filepath.Join(dir, videoName(i, video)), "-vf", "crop=2:2,scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1").Output()
	if err != nil || len(frame) != 3 {
		t.Errorf("case %d could not decode MP4: %v", i, err)
		return
	}
	for k, v := range want {
		if diff := int(frame[k]) - int(v); diff < -12 || diff > 12 {
			t.Errorf("case %d has wrong video %v, want %v", i, frame, want)
			break
		}
	}
}
