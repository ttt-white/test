package main

import (
	"context"
	"fmt"
	"sync"
	"time"
)

// The same queue arbitrates Playwright's worker tickets and native HTTP
// requests. Only start the timeout after dispatch, never while waiting.
func (w *Workbench) runAPIBatch(ctx context.Context, t *task, cases []TestCase) error {
	// A worker processes one complete sequence at a time. Each request still
	// competes for a global slot, so other batches can progress between calls.
	groups := make(chan []int)
	var running sync.WaitGroup
	defer running.Wait()
	defer close(groups)
	for range t.run.Workers {
		running.Go(func() {
			for group := range groups {
				for n, index := range group {
					if ctx.Err() != nil {
						return
					}
					q := &ticket{index: index, ready: make(chan struct{})}
					if !w.enqueue(t, q) {
						return
					}
					select {
					case <-ctx.Done():
						w.runMu.Lock()
						w.release(t, index)
						w.runMu.Unlock()
						return
					case <-q.ready:
					}
					if !w.runAPICall(ctx, t, index, cases[index]) {
						w.runMu.Lock()
						for _, remaining := range group[n+1:] {
							t.apply(event{Type: "end", Index: remaining, Status: "skipped", Text: "前序调用未通过，已跳过"})
						}
						w.runMu.Unlock()
						break
					}
				}
			}
		})
	}
	for i := 0; i < len(cases); {
		group := []int{i}
		link := t.run.Cases[i].Flow
		i++
		for link != nil && i < len(cases) && t.run.Cases[i].Flow != nil && t.run.Cases[i].Flow.Ref == link.Ref {
			group = append(group, i)
			i++
		}
		select {
		case groups <- group:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

func (w *Workbench) runAPICall(ctx context.Context, t *task, index int, row TestCase) bool {
	start := time.Now()
	w.runMu.Lock()
	t.apply(event{Type: "step", Index: index, Text: row.API.Method + " " + apiSafeURL(row.URL), Status: "running", At: start.UnixMilli()})
	w.runMu.Unlock()
	result := w.requestAPI(ctx, row, false)
	w.runMu.Lock()
	defer w.runMu.Unlock()
	defer w.release(t, index)
	t.run.Cases[index].API = &result.Stats
	status := "passed"
	if result.FailureKind != "" {
		status = "failed"
	}
	if ctx.Err() != nil {
		status = "canceled"
		result.Error = ""
		result.FailureKind = ""
	}
	requestStatus, requestError := status, result.Error
	failedStep := 0
	if status != "canceled" && len(result.Checks) > 0 {
		requestStatus = "passed"
		requestError = ""
	}
	if requestStatus == "failed" {
		failedStep = 1
	}
	t.apply(event{Type: "stepEnd", Index: index, Step: 1, Duration: result.Stats.Elapsed, Status: requestStatus, Text: requestError})
	for i, check := range result.Checks {
		s := "passed"
		if !check.Passed {
			s = "failed"
			if failedStep == 0 {
				failedStep = i + 2
			}
		}
		t.apply(event{Type: "step", Index: index, Status: s, Text: check.Text})
		t.apply(event{Type: "stepEnd", Index: index, Step: i + 2, Status: s, Text: check.Error})
	}
	msg := t.apply(event{Type: "end", Index: index, Step: failedStep, Status: status, Duration: time.Since(start).Milliseconds(), FailureKind: result.FailureKind, Text: result.Error})
	t.checkpoint()
	if t.logLine != nil {
		t.logLine(fmt.Sprintf("%s · HTTP %d · %d ms", msg, result.Stats.Status, result.Stats.Elapsed))
	}
	return status == "passed" || status == "canceled"
}
