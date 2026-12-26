package main

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"
)

// The same queue arbitrates Playwright's worker tickets and native HTTP
// requests. Only start the timeout after dispatch, never while waiting.
func (w *Workbench) runAPIBatch(ctx context.Context, t *task, cases []TestCase) error {
	var running sync.WaitGroup
	defer running.Wait()
	for index, row := range cases {
		q := &ticket{index: index, ready: make(chan struct{})}
		if !w.enqueue(t, q) {
			return errors.New("接口调度已停止")
		}
		select {
		case <-ctx.Done():
			w.runMu.Lock()
			w.release(t, index)
			w.runMu.Unlock()
			return ctx.Err()
		case <-q.ready:
		}
		running.Go(func() {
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
		})
	}
	return nil
}
