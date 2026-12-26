package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
)

func (w *Workbench) cli(args []string) error {
	flags := flag.NewFlagSet("pnpm e2e", flag.ContinueOnError)
	var workers int
	flags.Func("workers", "同时执行的用例数（1 至 4，Chromium 默认 1，ego lite 默认 4）", func(value string) error {
		n, err := strconv.Atoi(value)
		if err != nil || n < 1 || n > 4 {
			return errors.New("并发数应为 1 到 4 之间的整数")
		}
		workers = n
		return nil
	})
	browser := flags.String("browser", "chromium", "浏览器引擎 chromium 或 ego（ego lite 使用当前配置，仅可视化）")
	headless := flags.Bool("headless", false, "使用 1920×1080 无头模式")
	smoke := flags.Bool("smoke", false, "仅运行无需密钥的本地浏览器自检")
	mode := flags.String("mode", "", "本次强制使用 ai、script 或 yaml 执行，不更改已保存的用例")
	var yamlFiles []string
	flags.Func("yaml", "直接执行本地 Midscene YAML 文件，可重复传入并搭配 --workers，不写入用例库", func(path string) error {
		if strings.TrimSpace(path) == "" {
			return errors.New("请提供 YAML 文件路径")
		}
		yamlFiles = append(yamlFiles, path)
		return nil
	})
	target := flags.String("url", "", "YAML 未提供 web.url 时使用的目标网址")
	model := flags.String("model", "", "本次使用 env、模型 ID 或 供应商ID:模型ID")
	check := flags.Bool("check-model", false, "仅调用模型检测连通、视觉和定位能力，可能产生费用")
	list := flags.Bool("list", false, "列出已保存的用例和模型")
	var ids []string
	flags.Func("case", "用例 ID，可重复传入或用逗号分隔", func(s string) error {
		for _, id := range strings.Split(s, ",") {
			ids = append(ids, strings.TrimSpace(id))
		}
		return nil
	})
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("参数无效，请运行 pnpm e2e --help")
	}
	browserMode := "headed"
	switch *browser {
	case "chromium":
		if *headless {
			browserMode = "headless"
		}
	case "ego", "ego-lite":
		if *headless {
			return errors.New("ego lite 仅支持可视化，请去掉 --headless 或改用 Chromium")
		}
		browserMode = "ego"
	default:
		return errors.New("--browser 仅支持 chromium 或 ego")
	}
	if len(yamlFiles) > 0 {
		if *smoke || *list || *check || len(ids) > 0 || (*mode != "" && *mode != "yaml") {
			return errors.New("--yaml 仅可与 --url、--browser、--headless、--model、--workers 或 --mode yaml 搭配")
		}
		var files []TestCase
		for i, path := range yamlFiles {
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if len(data) > 512*1024 || strings.TrimSpace(string(data)) == "" {
				return fmt.Errorf("%s 为空或超过 512 KB", filepath.Base(path))
			}
			id := fmt.Sprintf("yaml-file-%d", i+1)
			files = append(files, TestCase{ID: id, Name: filepath.Base(path), Mode: "yaml", URL: *target, YAML: string(data)})
			ids = append(ids, id)
		}
		w.state.Cases = files
	} else if *target != "" {
		return errors.New("--url 仅用于 --yaml 文件")
	}
	if *mode != "" {
		if *mode != "ai" && *mode != "script" && *mode != "yaml" {
			return errors.New("--mode 仅支持 ai、script 或 yaml")
		}
		if *smoke || *check || *list {
			return errors.New("--mode 只适用于用例执行")
		}
		// The CLI owns this instance. Override its snapshot for this invocation only.
		for i := range w.state.Cases {
			w.state.Cases[i].Mode = *mode
		}
	}
	s := w.Library()
	if *list {
		for _, c := range s.Cases {
			fmt.Printf("%s  %s  [%s]\n", c.ID, c.Name, c.Mode)
		}
		fmt.Println("当前模型", s.Selected)
		for _, p := range s.Providers {
			for _, m := range p.Models {
				fmt.Printf("%s:%s  %s\n", p.ID, m.ID, p.Name)
			}
		}
		return nil
	}
	if *check {
		if *smoke || len(ids) > 0 {
			return errors.New("检测模型时不能同时运行自检或用例")
		}
		ref := *model
		if ref == "" {
			ref = s.Selected
		}
		c, err := w.resolve(ref)
		if err != nil {
			return err
		}
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		fmt.Printf("正在检测 %s 的模型能力，可能产生费用\n", c.Name)
		results, err := w.verify(ctx, c)
		if err != nil {
			return err
		}
		names := map[string]string{"text": "接口连通", "vision": "视觉理解", "aiLocate": "元素定位"}
		passed := true
		for _, result := range results {
			state := "通过"
			if !result.Passed {
				state = "失败 " + result.Message
				passed = false
			}
			fmt.Printf("%s · %s · %d ms\n", names[result.Name], state, result.Duration)
		}
		if !passed {
			return errors.New("模型能力检测未全部通过")
		}
		return nil
	}
	if *smoke && (len(ids) > 0 || *model != "") {
		return errors.New("浏览器自检无需指定模型或用例")
	}
	if !*smoke && len(ids) == 0 {
		var builtin []TestCase
		if err := json.Unmarshal(examples, &builtin); err != nil {
			return err
		}
		for _, e := range builtin {
			if slices.ContainsFunc(s.Cases, func(c TestCase) bool { return c.ID == e.ID }) {
				ids = append(ids, e.ID)
			}
		}
	}
	if workers == 0 {
		if browserMode == "ego" {
			workers = 4
		} else {
			workers = 1
		}
	}
	t, err := w.launch(ids, browserMode, *smoke, workers, *model, func(msg string) { fmt.Println(msg) })
	if err != nil {
		return err
	}
	if t.run.Browser == "ego" && t.run.Workers > 1 {
		fmt.Printf("ego lite · %d 个标签页并行，同一站点的标签页共享登录状态和站点数据\n", t.run.Workers)
	} else if t.run.Workers > 1 {
		fmt.Printf("并行运行 · 最多同时执行 %d 条用例\n", t.run.Workers)
	}
	interrupts := make(chan os.Signal, 1)
	signal.Notify(interrupts, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(interrupts)
	select {
	case <-interrupts:
		w.Stop()
		<-t.done
	case <-t.done:
	}
	r := t.run
	counts := map[string]int{}
	for _, c := range r.Cases {
		counts[c.Status]++
	}
	fmt.Printf("通过 %d · 失败 %d · 停止 %d · 耗时 %.2f 秒\n", counts["passed"], counts["failed"], counts["canceled"], float64(r.Duration)/1000)
	if r.Report {
		fmt.Println("测试报告", filepath.Join(t.dir, "index.html"))
	}
	if r.Replay {
		fmt.Println("Midscene 回放", filepath.Join(t.dir, "midscene.html"))
	}
	if r.Error != "" {
		return errors.New(r.Error)
	}
	if r.Status != "passed" {
		return fmt.Errorf("任务%s", statusName(r.Status))
	}
	return nil
}
