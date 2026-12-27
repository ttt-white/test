# Test 工作台轻量化与 E2E 重构

本文记录从 `31dd411` 迁移到轻量独立版的决策、验收方法与实测结果。开发仍使用 React 19、TypeScript、MyGo、Go、Tailwind CSS 4 和 base-nova。首次安装的操作步骤见 [README](../README.md#第一次运行)。

2026 年 12 月 27 日，工作台更名前在 macOS arm64 完成复测，八项预算均通过。安装镜像从 402.84 MiB 降到 9.18 MiB。5,000 条用例的 MyGo 桌面编辑和筛选 P95 分别为 35 ms 和 51 ms。详见[体积数据](#安装包与-web-实测)、[交互数据](#交互实测)和[验收清单](#验收清单)。

## 交付顺序

| 阶段          | 交付内容                                                        | 检查方法                                                  |
| ------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| P0 轻量包     | 签名应用、自有执行脚本、版本清单和独立锁文件                    | 挂载 DMG、检查包内容、签名、体积和隔离启动                |
| P0 运行环境   | 本机检测、主动安装、升级、取消、修复和复用                      | 空缓存安装、已有缓存验收、异常模拟和跨窗口互斥            |
| P1 用例与执行 | 分组导航、用例树、独立草稿、可调整工作区和步骤检查器            | 浏览器交互、真实并行回归、失败定位和单项重跑              |
| P1 性能       | 首屏拆包、虚拟滚动、按版本读取任务、按页读取历史                | 生产构建预算、Chromium、系统 WKWebView 和 MyGo 桌面各五轮 |
| P2 统一与回归 | 接口、调用动线、套件、草稿、分析、模型、设置和 Agent 沿用原服务 | Node、Go 竞态、UI 集成、安装包验收                        |

## 安装与升级

### 发布边界

macOS 下 `pnpm build` 是开发构建，依赖源码目录和项目内的 pnpm 安装。`pnpm build:portable` 在此基础上生成 `build/portable/darwin-<架构>/Test.app` 和 `Test-<架构>.dmg`。可把独立版复制到没有项目源码的目录。

[scripts/package-desktop.mjs](../scripts/package-desktop.mjs) 只按白名单复制工作台维护的执行代码。`Contents/Resources/runner` 内有 `e2e/`、标记 ESM 的 `package.json` 和 `runtime/`，不复制 Node.js、npm、node_modules、浏览器、FFmpeg、环境文件或工作区。脚本核对 [版本清单](../runtime/manifest.json)、两份独立锁文件和开发依赖，拒绝第二份 Playwright 运行时，重新签名后验证镜像并检查预算。本机临时签名只用于本地验收，对外分发还需 Developer ID 签名及 Apple 公证。

Windows 10 / 11 x64 通过 `pnpm build:windows` 生成安装程序和 ZIP，使用[相同的执行资源清单](../scripts/package-runner.mjs)。`Test.exe` 从同级 `runner` 加载执行脚本。Windows 通过选定的 `node.exe` 运行 `npm-cli.js`，本地后台、任务调度、登录和报告使用仅限当前用户的本机命名管道。安装器和执行器通过 Windows 作业对象管理子进程。Windows 10 的浏览器支持边界及验收命令见 [Windows 安装说明](../README.md#使用-windows-独立版)。

### 按功能准备环境

| 功能                                               | 最少依赖                                                    | 缺件时的处理                                              |
| -------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| 启动、编辑普通用例、历史与既有截图                 | 应用本体                                                    | 可在无 Node 环境使用                                      |
| 独立接口、OpenAPI 导入、接口回归、运行已有调用动线 | Go 服务                                                     | 仍须核对目标站点并确认请求                                |
| YAML 保存和导入校验                                | Node.js 24+、基础组件                                       | 保留编辑内容，可跳到运行环境                              |
| 录制网页操作                                       | Node.js、全局 Playwright、Chrome、Windows Edge 或 Chromium           | 不需要模型、Midscene 或录屏组件                           |
| 可视化脚本                                         | Node.js、基础组件、全局 Playwright、Chrome、Windows Edge 或 Chromium | 使用临时浏览器配置。启用录屏时还需 Playwright FFmpeg      |
| 无头脚本                                           | 浏览器优先用 Chromium Headless Shell，Windows 可使用完整 Chromium、Chrome 或 Edge              | 保留 1920 × 1080、DPR 1 的视口                            |
| AI 与 YAML 执行                                    | 在对应脚本环境上加 Midscene 1.21.2                          | AI 操作与断言按实际步骤要求模型。纯本地 YAML 无需模型密钥 |
| ego lite                                           | Node.js、基础组件、全局 Playwright 调度器、ego-browser CLI  | AI 与 YAML 再加载 Midscene。连续录屏需系统 FFmpeg         |
| 报告与回放                                         | 既有索引直接读取，旧版回放首次解析需 Node.js 和 Midscene    | 无索引时按需生成 `timeline.json`，保留原报告              |
| 系统转码                                           | 可选的本机 FFmpeg                                           | 不具备转换条件时保留原始 WebM                             |

1. 从「运行设置 → 管理运行环境」或「配置管理 → 运行环境」进入。常规检测只读取本机组件，按钮「本地自检」会实际启动可用浏览器，在临时页面验证定位和断言。侧栏「浏览器自检」会通过调度器生成一次自检记录。自检不调用模型、不下载安装。
2. 在 [Node.js 官方下载页](https://nodejs.org/zh-cn/download) 安装 Node.js 24+ 和 npm。应用按手选路径、系统 PATH、Homebrew 和 NVM 等位置查找。手选文件移动时可重新选择或恢复自动查找。工具进程优先使用选中的 Node 所在目录。
3. 用 [npm root -g](https://docs.npmjs.com/cli/v11/commands/npm-root/) 找到当前安装对应的全局 Playwright。未安装或版本偏旧时，由用户点击安装或升级，目标为 `playwright@1.66.1`。高版本先检查可用 API、测试实例和浏览器注册表，通过就复用。自检不兼容则提示手动修复，不自动降级。全局升级会影响同一 npm 前缀下的其他项目。
4. `runtime/base` 固定 js-yaml 4.3.3 与 dotenv 17.4.2。`runtime/midscene` 固定 @midscene/core、shared 和 web 1.21.2。分别按 [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/) 从锁文件安装，禁用生命周期脚本、审计和资助提示，保持与锁文件相同的 peer 解析选项。安装到工作台用户目录的 `runtime/<组件>/<版本>/install-*`。加载与版本校验通过后原子更新 `active`，失败或取消会清理本次暂存目录并保留先前有效副本。全局 npm 和 Playwright 共享缓存由各自工具管理，不承诺对全局写入做事务回滚。
5. 根据 [Playwright 浏览器文档](https://playwright.dev/docs/browsers) 区分 `--no-shell` 和 `--only-shell`。使用实际启用的 Playwright 定位本机缓存。可视化执行与录制优先使用系统 Chrome，Windows 其次使用 Edge，最后使用完整 Chromium。无头执行优先选 Headless Shell。Windows 在工作区记录自检启动失败的浏览器标识，常规检测、录制和运行都会跳过该版本。更新浏览器或重新自检成功后即可恢复。切换浏览器只发生在运行前，不会重放任何已执行步骤。可关闭录屏以减少所需组件。Playwright 的浏览器安装命令也可能同时补齐自身所需的 FFmpeg。
6. 一键安装依次检查 Playwright、基础组件、Midscene、Chromium、Headless Shell 和 Playwright FFmpeg，跳过已就绪的组件。若只使用部分功能，建议逐项安装。进度反映阶段及工具输出的百分比，非逐字节下载统计。取消后已完成的组件可继续使用，离开页面仍跟踪安装状态。

Windows 用户目录默认为 `%APPDATA%\Midscene Workbench`，macOS 默认为 `~/Library/Application Support/Midscene Workbench`，可用已有的 `MIDSCENE_WORKBENCH_HOME` 隔离。运行环境页按文件大小估算已定位的工具、工作台组件目录及匹配的浏览器缓存。此估算不包括系统 Chrome 和 Edge、其他浏览器版本、npm 缓存、工作区历史、录屏或磁盘分配差异。外置后首次安装包变小，用户安装全部组件后仍需为这些文件留足空间。

### 服务、互斥与兼容

- 协议版本为 8，运行环境管理自版本 7 起可用。桌面端通过 `RuntimeStatus()`、`CheckRuntime()`、`InstallRuntime(component)`、`RuntimeInstallStatus(id)` 和 `CancelRuntimeInstall(id)` 管理组件。`ChooseNode(automatic)` 使用原生文件选择器，`OpenNodeDownload()` 只打开官方地址。前端不能提交命令行或自定义安装参数。
- 服务将安装限制在允许的组件清单内，安装和切换 Node 使用独占文件锁，运行、录制、验证和旧回放解析持有共享锁。不同窗口不能并发安装同一套组件。取消会终止安装进程组。无写权限时提示选择用户可写 npm 前缀，磁盘不足或下载失败会显示可重试提示，不执行 `sudo`，不把原始 npm 日志或代理地址返回 UI。
- `[RUNTIME_MISSING]` 指需要安装或修复组件，`[RUNTIME_BUSY]` 指安装或执行冲突。CLI 使用退出码 6，Agent 与 MCP 保留可识别错误，定时任务记录暂停原因。它们没有自动安装路径。旧服务的 `BoardChanges` 调用回退到 `Board`，新安装接口明确提示升级。关闭旧窗口和 MCP 连接后，等任务完成、后台空闲约 60 秒再打开。
- [运行时加载器](../e2e/runtime-loader.mjs) 在单次 Node 进程与 Playwright worker 内统一 ESM 和 CommonJS 的模块解析，让 CLI、`playwright/test`、Midscene 使用的 `@playwright/test` 共用全局 Playwright，避免修改项目或系统的 `NODE_PATH`。开发模式继续使用现有项目依赖。

## 工作区与证据

| 开源项目                                                                     | 对照能力                   | 本次实现与边界                                                                                                          |
| ---------------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [Playwright UI Mode](https://playwright.dev/docs/test-ui-mode)               | 筛选用例、时间线、步骤详情 | 同屏选择、运行、停止、定位和单条重跑。复用当前引擎输出                                                                  |
| [Cypress Open Mode](https://docs.cypress.io/app/core-concepts/open-mode)     | 命令日志与固定查看         | 点击某一步可暂停跟随并固定对应证据。没有采集 DOM 快照                                                                   |
| [Allure Report](https://allurereport.org/docs/history-and-retries/)          | 历史和重试关系             | 最近通过、基准对照、原批次关联、失败分类和恢复通过。保留原有稳定性口径                                                  |
| [TanStack Virtual](https://tanstack.com/virtual/latest/docs/api/virtualizer) | 窗口化列表与预渲染         | 用例树与执行日志使用 `@tanstack/react-virtual@3.15.4`。树按可见节点扁平化，大于 80 行即启用，以便中等列表也满足挂载预算 |

「测试开发」包含端到端测试、接口测试、套件和草稿。「测试执行」包含任务中心和运行历史。「质量分析」分为失败诊断、稳定性与 AI 用量。「配置管理」分为环境管理、运行设置、运行环境、模型配置和 Agent 接入。环境管理负责目标站点映射，运行环境负责本机工具，两者独立。

- 默认窗口 1280 × 820。拖动或用方向键调整分隔线，双击还原。中等窗口切换编辑和检查器，窄屏按用例、编辑、检查器、执行分区切换。支持折叠菜单、深浅主题、减少动画和键盘导航。
- ⌘ K 全局搜索，⌘ F 筛选用例，⌘ S 保存。按状态或类型筛选、折叠分组和切换页面保留跨项目勾选。只看已选可以核对隐藏项。组运行按当前匹配集执行，单条运行只执行该用例及其数据行。
- 顶部工具栏表示下一次执行配置，底部批次信息表示正在查看的实际结果。脚本、AI、ego lite 和 YAML 保持独立编辑内容。专注编辑时保留表单，同一批次刷新不会重置输入或焦点。首次保存返回 ID 时保留后续输入。保存期间切换用例，旧的响应不会盖掉新草稿。
- 检查器优先定位首个可确认的失败步骤。指定用例有多行时优先失败行。没有可靠定位的旧记录明确提示缺失。固定步骤后，运行完成和其他任务到来都不会替换正在查看的批次。选择「自动跟随」可恢复当前批次内的跟踪。切换窄屏分区或重新打开面板后，跟随模式定位当前步骤，暂停模式恢复原滚动位置。
- 只关联已有错误、步骤耗时、用例结束截图、录屏及脱敏请求摘要。步骤录屏定位到相对录制起点的步骤时间，诊断页「失败录屏」另保留失败结束前 3 秒的上下文。截图只代表整条用例结束时刻。截图差异交由 Web Worker 计算，仍受同尺寸和 1600 万像素限制。
- 没有新增完整 Trace、DOM 快照、请求体、响应正文或敏感头采集。原有录屏保留策略不变。媒体、静态路径、脚本和错误原文仍可能包含业务数据，导出前请检查。AI 请求只在需要模型的操作中按原有配置发送。

## 加载与交互性能

`App.tsx` 组织导航、布局和页面间协作。`useCaseEditor` 管理草稿，`useRunLauncher` 计算选中范围、数据行、模型要求和启动参数，`WorkbenchToolbar` 渲染配置，`useTaskBoard` 和 `useRuntime` 独立跟踪任务与安装。搜索索引按不可变用例对象缓存。输入期间只比较当前草稿，共用的 YAML 解析结果和错误最多保留 16 份。CodeMirror 核心、各语言包、报告、录制、登录和版本工具按需加载。

保留活动时 450 ms、空闲时 1,500 ms 的轮询间隔。`BoardChanges(version)` 对未变化的版本只返回版本号。有变化时返回当前活动任务快照和每批次版本，React 复用未变化的批次。定时检查独立于响应是否包含快照。历史页、任务中心和诊断按需读取分页，最多复用 8 份已完成的详情，工作区版本变化时失效。

### 安装包与 Web 实测

基线来自 `31dd411` 的 macOS 独立版和默认 AI 用例首屏。未测过的原始场景用「—」表示。体积降幅均按未取整的复测数据计算。

| 指标                           |   原始基线 |      预算 |       复测 |      降幅 |
| ------------------------------ | ---------: | --------: | ---------: | --------: |
| macOS arm64 DMG                | 402.84 MiB |  ≤ 10 MiB |   9.18 MiB |    97.72% |
| 安装后应用                     | 约 918 MiB |  ≤ 25 MiB |  19.93 MiB | 约 97.83% |
| 默认首屏 JS                    |  610.6 KiB | ≤ 500 KiB | 461.60 KiB |    24.40% |
| 默认首屏 CSS                   |  126.3 KiB |  ≤ 90 KiB |  82.85 KiB |    34.40% |
| 自动显示历史检查器时的首屏 JS  |          — | ≤ 500 KiB | 480.51 KiB |         — |
| 自动显示历史检查器时的首屏 CSS |          — |  ≤ 90 KiB |  87.73 KiB |         — |
| 最大异步 JS                    |          — | ≤ 320 KiB | 288.13 KiB |         — |
| 最大异步 CSS                   |          — |  ≤ 25 KiB |   8.75 KiB |         — |

### 交互实测

5,000 条用例的目标为编辑 P95 ≤ 50 ms、筛选 P95 ≤ 100 ms、挂载节点 ≤ 100、首次加载最长任务 ≤ 100 ms。表中延迟和最长任务均以毫秒为单位。复测各行汇总五轮，历史翻页另计。只有 Chromium 提供最长任务数据。

| 环境                      | 数据规模     | 编辑 P95 | 筛选 P95 | 翻页 P95 | 最大挂载数 | 首次最长任务 |
| ------------------------- | ------------ | -------: | -------: | -------: | ---------: | -----------: |
| 原始基线 · Chromium       | 5,000 条用例 |      184 |      450 |        — |      5,000 |          540 |
| Chromium 161.0.8219.4     | 1,000 条用例 |     33.9 |     50.7 |        — |         51 |           55 |
| Chromium 161.0.8219.4     | 5,000 条用例 |     33.9 |     50.5 |        — |         51 |           53 |
| Chromium 161.0.8219.4     | 1,000 批历史 |        — |        — |     50.1 |         30 |         < 50 |
| 系统 WKWebView            | 1,000 条用例 |       34 |       51 |        — |         51 |            — |
| 系统 WKWebView            | 5,000 条用例 |       34 |       51 |        — |         51 |            — |
| 系统 WKWebView            | 1,000 批历史 |        — |        — |       52 |         30 |            — |
| MyGo 原生窗口与独立版服务 | 1,000 条用例 |       34 |       51 |        — |         51 |            — |
| MyGo 原生窗口与独立版服务 | 5,000 条用例 |       35 |       51 |        — |         51 |            — |
| MyGo 原生窗口与独立版服务 | 1,000 批历史 |        — |        — |       51 |         30 |            — |

### 复测方法

在 macOS 27.2.1 arm64 上使用 Node.js 24.2.0、pnpm 12.18.0、Go 1.27.5 和项目锁定的 Playwright 1.66.1。DMG 取文件字节数，应用用 `du -sk` 统计分配空间。首屏 JS 和 CSS 按未压缩字节数统计，1 KiB 为 1,024 字节。构建脚本递归读取 Vite 清单的静态依赖，分别统计默认 AI 用例、已有历史自动打开检查器两种入口。浏览器回归通过 Resource Timing 逐项核对实际加载的文件和字节数。用户主动打开的脚本、YAML、报告等功能单独检查异步分块预算。`build/web-budget.json` 另列 gzip 大小与全部分块。

- 对 1,000 条用例、5,000 条用例、1,000 批历史各做五轮，窗口为 1280 × 820。用例每 50 条一组。每轮连续编辑 20 次、筛选 20 次，搜索唯一尾号、全部名称、项目和空搜索。输入到界面更新后等待两次动画帧，核对内容与焦点。P95 取五轮合并样本排序后的第 95 百分位。挂载数包含用例和分组节点，取采样最大值。
- 历史每轮遍历全部 34 页，页容量 30，检查末页与挂载行数。模拟桥接另核对分页和详情读取次数。Chromium 首次加载最长任务采用 Long Tasks API，取初始化阶段所有轮次的最大值，未观察到 50 ms 以上任务时记为 < 50 ms。系统 WebView 未提供该 API。
- Chromium 和 [Swift 系统 WKWebView](../scripts/benchmark-webview.swift) 使用同一生产构建与隔离样本。用例通过浏览器预览的本地存储读取，模拟桌面桥接提供历史。这两组数据用于比较渲染和交互开销。
- [MyGo 桌面基准](../backend/native_ui_test.go) 使用测试专用编译标记、非持久化 WebView 和生产前端。独立版 Go 服务从临时目录读取相同的用例与历史文件，经真实的 MyGo 绑定和 IPC 传输。每组复用一个服务，五轮分别启动新窗口，允许复用已建立的历史索引。测试窗口不抢焦点，仅在性能测试期间关闭测试窗口的后台限速。结果不包含完整应用进程的冷启动时间。
- 原始结果位于 `build/benchmark-chromium.json`、`build/benchmark-webview.json` 和 `build/benchmark-desktop.json`。每次测试覆盖同名文件，避免同时运行构建、浏览器回归和性能测试。

## 验收清单

| 范围     | 验收内容                                                                                                                                        | 结果                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 工具链   | 冻结安装、绑定生成、类型检查、Oxlint、ESLint、生产构建、体积预算、33 项 Node 测试                                                               | 通过                                            |
| 运行环境 | 自动与手选路径、旧版升级、较高版复用和不降级、取消、重复安装、重试、权限和磁盘不足、离线、失败保留旧版本                                        | 通过。错误场景与版本组合使用隔离测试环境        |
| 最小依赖 | 缺少 Node 时启动服务、普通用例读写、OpenAPI 解析、HTTP 调试、回归和历史，CLI、MCP 与定时任务不触发安装                                          | 通过                                            |
| 协议     | 步骤开始与结束、调度、停止、运行版本、空响应和旧服务兼容                                                                                        | 通过                                            |
| 操作界面 | 360 × 480 以及 768、1280、1440、1920 宽度，深浅主题、键盘、分隔线、搜索定位、跨页编辑、延迟保存、窄屏运行和停止按钮可用性                       | 通过                                            |
| 步骤证据 | 5,000 步虚拟滚动、暂停、固定、完成后保留位置、视频定位、请求摘要、用例结束截图、单行重跑                                                        | 通过                                            |
| 真实回归 | 两条跨项目用例并行执行，真实浏览器产生 403 断言失败，检查预期与实际、像素差异、最近通过、单条重跑和恢复通过                                     | 通过。网页与服务均为本机测试环境                |
| 其他模块 | 接口导入、调试、认证、回归、调用动线、套件、环境、草稿、备份、历史、稳定性与用量、Agent 权限和服务                                              | 通过，见下方回归命令                            |
| 独立包   | 只读挂载后复制并卸载 DMG，校验应用签名、空缓存下载及已有缓存复用、旧工作区与历史、基础组件独立保存 YAML、未装 SDK 运行脚本、AI 与回放、录制脱敏 | 两种模式均通过，使用临时 HOME、npm 前缀和工作区 |

原生窗口检查还分别覆盖了全新目录和旧版工作区。首次启动没有创建执行记录，没有安装任何依赖，可直接打开独立接口工具。旧版数据可在无 Node 时新增并删除普通用例、打开历史步骤，并在桌面资源协议下运行截图对照 Worker。验收结束后再次比对原有用例和历史文件。

### 可复现命令

在已安装开发工具和浏览器缓存的 macOS 上按序运行。两种安装包验收需要网络。视频校验使用本机 FFmpeg 合成临时样本。测试只用本机站点和模拟模型，无需在个人工作区设置定时任务或模型凭据。

```sh
pnpm install --frozen-lockfile
pnpm generate
pnpm typecheck
pnpm lint
pnpm build:web
pnpm check:web-budget
node --test e2e/*.test.ts e2e/*.test.mjs
WORKBENCH_CAPTURE_HEADED=1 node --test e2e/manual-recorder.test.mjs
WB_UI_VIDEO=1 node scripts/check-workbench.mjs
WB_UI_VIDEO=1 WB_UI_SHOTS=build/e2e-ui pnpm check:workspace
go test ./...
go test -race ./...
go vet ./...
go vet -tags workbench_native_test,mygo_noinspector ./...
WORKBENCH_REGRESSION_UI=1 MIDSCENE_API_UI=1 go test -race -count=1 ./...
WORKBENCH_INTEGRATION=1 go test -race -count=1 -timeout 16m ./...
pnpm benchmark:workbench
pnpm benchmark:webview
pnpm build
pnpm build:portable
pnpm benchmark:desktop
pnpm verify:portable
WORKBENCH_VERIFY_DOWNLOAD=1 pnpm verify:portable
git diff --check
```

### 验收边界

上文的性能数据来自单台 Apple Silicon Mac。未使用真实付费模型、个人浏览器资料或真实业务账号。ego lite 已检查编辑、依赖提示和本地调度，未在用户的真实 ego lite 空间中执行专项测试。正式分发前还需要在目标 Mac 上检查 Developer ID、公证、首次启动和组织安装策略。若另发 Intel 版，需使用对应架构重新构建并完整验收。

Go 入口迁移到 [backend/](../backend/) 后，在 Wine 模拟的 Windows 10（19045）上检查了安装版，在模拟的 Windows 11（22000）上检查了 ZIP 版。两个版本都通过了 WebView2 窗口和无头浏览器自检，安装版与 ZIP 共用的 37 个文件逐一比对一致。Windows 真机验收仍待完成。
