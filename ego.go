package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

func egoBinary() string {
	if bin, err := exec.LookPath("ego-browser"); err == nil {
		return bin
	}
	home, _ := os.UserHomeDir()
	for _, path := range []string{filepath.Join(home, ".local/bin/ego-browser"), "/opt/homebrew/bin/ego-browser", "/usr/local/bin/ego-browser"} {
		if bin, err := exec.LookPath(path); err == nil {
			return bin
		}
	}
	return ""
}

// The CLI accepts a script on stdin. No credentials, user scripts or page data
// travel in the process arguments. Never use a pre-existing task space.
type egoSpace struct{ binary, name string }

func (s egoSpace) round(ctx context.Context, body string) (string, error) {
	cmd := exec.CommandContext(ctx, s.binary, "nodejs")
	cmd.Env = connection{}.env()
	cmd.Stdin = strings.NewReader(fmt.Sprintf("const name = %q;\n", s.name) + body)
	data, err := cmd.Output()
	if err != nil {
		return "", errors.New("ego lite 无法连接，请确认应用已安装且 ego-browser 可用")
	}
	for line := range strings.SplitSeq(string(data), "\n") {
		if value, found := strings.CutPrefix(line, "WB_RESULT="); found {
			return strings.TrimSpace(value), nil
		}
	}
	return "", errors.New("ego lite 未返回任务状态，请检查是否已接管或关闭测试空间")
}

var egoLabel = regexp.MustCompile("^p[0-9]+$")

func (s egoSpace) create(parent context.Context, count int) ([]string, error) {
	// Finish creation even if Stop is clicked mid-start, so cleanup knows which
	// task to release. A canceled context never starts the test workers.
	if parent.Err() != nil {
		return nil, parent.Err()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	result, err := s.round(ctx, fmt.Sprintf(`const task = await createTaskSpace(name);
 const labels = ['p1'];
 while(labels.length < %d) labels.push((await task.newPage()).label);
 console.log('WB_RESULT='+JSON.stringify(labels));`, count))
	if err != nil {
		return nil, err
	}
	var labels []string
	if json.Unmarshal([]byte(result), &labels) != nil || len(labels) != count {
		return nil, errors.New("ego lite 未成功分配测试标签页")
	}
	seen := map[string]bool{}
	for _, label := range labels {
		if !egoLabel.MatchString(label) || seen[label] {
			return nil, errors.New("ego lite 返回了无效的测试标签页")
		}
		seen[label] = true
	}
	return []string{"WB_EGO_CLI=" + s.binary, "WB_EGO_SPACE=" + s.name, "WB_EGO_PAGES=" + result}, nil
}
func (s egoSpace) finish() error {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	_, err := s.round(ctx, `const space=(await listTaskSpaces()).find(item=>item.name===name);
 if (space && space.ownership==='agent') {
   const task=await useTaskSpace(name);
   await task.finish({keep:[]});
 }
 console.log('WB_RESULT=done');`)
	if err != nil {
		return errors.New("未能结束 ego lite 测试空间，请在浏览器中检查 " + s.name)
	}
	return nil
}
