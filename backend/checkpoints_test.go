package main

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestCheckpointRecovery(t *testing.T) {
	w := newTestApp(t)
	dir := filepath.Join(w.home, "runs", "delta")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	job := task{dir: dir, run: Run{ID: "delta", Status: "running", Browser: "api", Cases: []CaseResult{{ID: "a", Status: "pending"}, {ID: "b", Status: "pending"}}}}
	if err := writeJSON(filepath.Join(dir, "progress.json"), job.run); err != nil {
		t.Fatal(err)
	}
	job.run.Cases[0].Status = "running"
	job.checkpoint(0)
	job.run.Cases[0].Status = "passed"
	job.checkpoint(0)
	job.run.Cases[1].Status = "running"
	job.checkpoint(1)
	journal := filepath.Join(dir, journalName)
	f, err := os.OpenFile(journal, os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(`{"index":1`); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if err := w.recoverRuns(); err != nil {
		t.Fatal(err)
	}
	result, err := w.findRun("delta")
	if err != nil || fileExists(journal) || result.Cases[0].Status != "passed" || result.Cases[1].Status != "interrupted" {
		t.Fatal(result, err)
	}
}
func BenchmarkCheckpoint(b *testing.B) {
	for _, n := range []int{100, 1000} {
		dir := b.TempDir()
		job := task{dir: dir}
		for i := range n {
			job.run.Cases = append(job.run.Cases, CaseResult{ID: fmt.Sprint(i), Name: "订单查询", Status: "passed", Steps: []Step{{Text: "字段值相等", Status: "passed"}}})
		}
		b.Run(fmt.Sprintf("full/%d", n), func(b *testing.B) {
			for b.Loop() {
				if err := writeJSON(filepath.Join(dir, "progress.json"), job.run); err != nil {
					b.Fatal(err)
				}
			}
		})
		b.Run(fmt.Sprintf("delta/%d", n), func(b *testing.B) {
			for b.Loop() {
				job.checkpoint(n - 1)
			}
			if job.run.Error != "" {
				b.Fatal(job.run.Error)
			}
		})
	}
}
