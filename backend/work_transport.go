//go:build workrunner

// Only the Work sidecar reads requests from the host's private pipes.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"sync"
	"time"
)

func (s *workServer) serve(ctx context.Context, in io.Reader, out io.Writer) error {
	if err := os.MkdirAll(s.home, 0700); err != nil {
		return err
	}
	lock, err := lockFile(s.home, "work.lock", true)
	if err != nil {
		return err
	}
	defer lock.Close()
	ctx, cancel := context.WithCancel(ctx)
	defer s.close()
	var wg sync.WaitGroup
	defer wg.Wait()
	defer cancel()
	enc, dec := json.NewEncoder(out), json.NewDecoder(in)
	var mu sync.Mutex
	capacity := make(chan struct{}, 32)
	for {
		var p workPacket
		if err := dec.Decode(&p); err != nil {
			if errors.Is(err, io.EOF) || ctx.Err() != nil {
				return nil
			}
			return err
		}
		capacity <- struct{}{}
		wg.Go(func() {
			defer func() { <-capacity }()
			r := workReply{Seq: p.Seq}
			data, e := s.call(ctx, p)
			if e != nil {
				r.Error = mask(e.Error())
				if strings.Contains(r.Error, s.home) || strings.Contains(r.Error, s.root) {
					r.Error = "本机测试文件不可用，请检查组件与存储权限"
				}
			} else {
				r.Data = data
			}
			mu.Lock()
			defer mu.Unlock()
			_ = enc.Encode(r)
		})
	}
}
func (s *workServer) call(ctx context.Context, p workPacket) (any, error) {
	if p.Method == "hello" {
		return workMap{"protocol": workProtocol, "limit": cap(s.slots)}, nil
	}
	if len(p.Params) > 16<<20 {
		return nil, workInvalid
	}
	v, err := s.session(p)
	if err != nil {
		return nil, err
	}
	var a workArgs
	if len(p.Params) > 0 && json.Unmarshal(p.Params, &a) != nil {
		return nil, workInvalid
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	for id, plan := range v.plans {
		if time.Now().After(plan.expires) {
			delete(v.plans, id)
		}
	}
	for id, j := range v.jobs {
		if time.Now().After(j.expires) {
			j.cancel()
			delete(v.jobs, id)
		}
	}
	return v.dispatch(ctx, p, a)
}

func (v *workSession) pollJob(p workPacket, a workArgs) (any, error) {
	j := v.jobs[a.JobID]
	if j == nil || j.frame != p.Frame {
		return nil, workInvalid
	}
	if p.Method == "testing.capture.finish" {
		v.desktop.EndCapture(a.JobID)
	}
	if p.Method == "testing.jobs.cancel" {
		j.cancel()
		v.desktop.EndCapture(a.JobID)
		v.w.stopDebugAPI(a.JobID)
		delete(v.jobs, a.JobID)
		return workMap{"status": "cancelled"}, nil
	}
	select {
	case <-j.done:
		delete(v.jobs, a.JobID)
		if j.err != nil {
			return nil, j.err
		}
		return workMap{"status": "done", "result": j.result}, nil
	default:
		return workMap{"status": "running"}, nil
	}
}
