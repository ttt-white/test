<img src="public/mark.svg" align="right" width="76" height="76" alt="" />

# Test · 桌面自动化测试工作台

**[官方网站](https://ttt-white.github.io/test/)** · [官方博客](https://ttt-white.github.io/test/blog/) · [下载最新版](https://github.com/ttt-white/test/releases/latest) · [所有版本](https://github.com/ttt-white/test/releases) · [中文更新日志](CHANGELOG.md)

**[中文使用手册（PDF）](output/pdf/Test-使用手册.pdf)** · [离线网页版](public/user-guide.html) · 工作台左下角「使用帮助」

第一次使用可从第 1 章的本地自检和第 2 章的免模型表单练习开始。只测接口可从第 7 章开始。第 12 章说明如何导入用例、备份和恢复，第 14 章提供常见问题速查。

在 Windows 10 / 11 x64 或 macOS 上用中文步骤、浏览器脚本或 Midscene YAML 测试网页，也可以直接调试 HTTP 接口、导入 OpenAPI / Swagger JSON 并运行接口回归。桌面端、CLI 和 MCP 共用本机 Go 服务、用例库、模型选择和运行记录。前端采用 MyGo、React、Tailwind CSS 和 shadcn/ui，Node 进程负责 Playwright Test 调度、Midscene 操作及回放。

[接口与端到端测试扩展路线图](docs/testing-roadmap.md)列出了现有能力、建议优先级和验收场景。

## 下载与升级

在[版本列表](https://github.com/ttt-white/test/releases)选择一个版本，点击该版本「下载」下的系统名称。每个正式版都保留中文更新说明和安装包。

| 设备                         | 安装包                          |
| ---------------------------- | ------------------------------- |
| macOS · Apple 芯片（M 系列） | `test-<版本>-darwin-arm64.dmg`  |
| macOS · Intel                | `test-<版本>-darwin-amd64.dmg`  |
| Windows 10 / 11 x64          | `test-setup-<版本>-amd64.exe`   |
| Windows x64 便携版           | `test-<版本>-windows-amd64.zip` |

桌面独立版启动后会在后台检查正式版，持续运行时每天再检查一次。点侧栏「检查更新」或「有新版本」可查看上次检查时间、离线中文日志和自动检查开关。有新版时，先保存编辑并等任务结束，再点「下载并安装」。安装后可选择「立即重启」或「稍后」。要下载旧版，请点「历史版本」。手动换回旧版前请备份工作区。浏览器预览和开发构建不会自行升级。

客户端只安装用项目更新私钥签名的包。它会尝试增量更新，必要时下载完整更新包。首次下载时可用同一版本的 `SHA256SUMS.txt` 核对文件。macOS 版使用临时签名，尚未通过 Apple 公证。Windows 程序没有发布者代码签名，系统可能会提示来源无法验证。

## 第一次运行

### 使用 Windows 独立版

同一份 x64 安装包用于 Windows 10 和 Windows 11。建议在 Windows 10 22H2 或 Windows 11 上使用当前的 [WebView2 Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。如果打开时提示缺少 WebView2，请按提示从微软安装，然后重新打开 Test。

1. 双击 `test-setup-<版本>-amd64.exe`，默认安装到 `%LOCALAPPDATA%\Programs\Test`。免安装时，先完整解压 `test-<版本>-windows-amd64.zip`，保留 `Test.exe` 旁的 `runner` 文件夹和使用手册。两个版本使用同一用户的工作区。升级前请保存编辑、结束任务并退出旧版。
2. 在「配置管理 → 运行环境」安装或选择带 npm 的 Node.js 24+。若刚安装后仍找不到，点击「选择 Node」，选择 `C:\Program Files\nodejs\node.exe`，也可在 PowerShell 用 `where.exe node` 查找。纯 HTTP 调试、编辑和历史浏览无需 Node.js。
3. 点击「安装缺失组件」，等待进度完成。执行「本地自检」后，再点侧栏的「浏览器自检」。安装失败时可展开对应组件核对路径，检查网络、npm 源和用户写入权限后点「重试」。

[Playwright 的系统要求](https://playwright.dev/docs/intro#system-requirements)列出 Windows 11 及以上版本。工作台保留 Windows 10 兼容路径，浏览器执行以本机自检为准。可视化模式和录制依次查找 Chrome、Edge、Chromium。无头模式优先使用 Headless Shell，缺少时依次查找完整 Chromium、Chrome 和 Edge。Windows 会跳过本地自检启动失败的浏览器。修复后请再次点击「本地自检」。切换浏览器只发生在执行前，工作台不会自动重跑已开始的操作。录屏需要 Playwright FFmpeg，也可以在「运行设置」关闭录屏。

工作区默认位于 `%APPDATA%\Midscene Workbench`，包括用例、历史记录和按需安装的组件。模型密钥、网站登录信息和接口密钥由 Windows 凭据管理器保存。下文中的「钥匙串」在 Windows 上对应「凭据管理器」，⌘ 对应 Ctrl。全局搜索按 `Ctrl+K`，筛选用例按 `Ctrl+F`，保存按 `Ctrl+S`。

默认安装目录的 PowerShell 示例，使用 ZIP 时请把第一行换成实际解压路径。

```powershell
$App = Join-Path $env:LOCALAPPDATA 'Programs\Test\Test.exe'
& $App agent doctor --json | Out-Host
& $App e2e --smoke --headless | Out-Host
```

### 使用 macOS 独立版

打开 DMG，可先双击「Test 使用手册.html」查看离线说明。将 `Test.app` 拖入「应用程序」。启动后就可以编辑普通用例、查历史、导入 OpenAPI、调试 HTTP 或运行接口回归。执行网页测试前，在「配置管理 → 运行环境」检测本机组件。也可从「运行设置」、录制窗口、使用帮助或底部状态栏进入。

macOS 菜单栏和窗口标题均显示「Test」，文件、编辑、显示、窗口菜单及打开和保存面板均使用简体中文。原有工作区和用例保持不变。若配置过命令行或 MCP 启动路径，请更新为 `Test.app/Contents/MacOS/Test`。若仍显示旧菜单，请保存编辑内容并退出旧版，再打开新版。

### 安装与检查运行组件

1. 没有 Node.js 或版本低于 24 时，点「官方下载」打开 [Node.js 安装页](https://nodejs.org/zh-cn/download)。安装 Node.js 24+ 及 npm 后点「重新检测」。支持系统路径、NVM、macOS Homebrew 和「选择 Node」。手选路径优先，文件移动后可重新选择或恢复自动查找。
2. 点「仅看待处理」可筛出尚未就绪的标准组件。按下表逐项安装，或点「安装缺失组件」一次补齐。可选工具单独列出。安装时可以回到编辑页，随后再查看进度、取消或重试。首次安装需联网，启动、自检、CLI、MCP 和定时任务均不会触发安装。
3. 点「本地自检」核对组件加载与浏览器启动。需要验证完整执行链时，在侧栏点「浏览器自检」。如使用模型，在「模型配置」选择供应商和模型。用于项目开发的 `.env.local` 不会随应用分发。

| 要做的事 | 独立版需要的组件 |
| --- | --- |
| 普通编辑、历史浏览、HTTP 调试与回归、OpenAPI 导入 | 内置 Go 服务即可 |
| YAML 保存与导入校验 | Node.js 和 YAML 基础组件 |
| 可视化录制 | Node.js、全局 Playwright、系统 Chrome、Windows Edge 或匹配的 Chromium |
| 网页脚本 | Node.js、基础组件、全局 Playwright 和可用浏览器。无头模式优先使用 Headless Shell |
| AI 或 YAML 执行 | 在对应脚本环境上加 Midscene。根据步骤判断是否调用模型 |
| ego lite | Node.js、基础组件、全局 Playwright 和已启用 CLI 的 ego lite。AI 与 YAML 另需 Midscene |
| 录屏 | Chromium、Edge 或 Chrome 需要 Playwright FFmpeg。MP4 转码和 ego lite 录屏需系统 FFmpeg |
| 回放 | 已生成索引可直接读取，旧版报告首次解析需要 Node.js 和 Midscene |

展开组件右侧的箭头可查看安装路径，以及已就绪组件的修复入口。如果旧版在 Node.js 26 下显示 Playwright 已有版本但校验失败，或 Midscene 下载后仍显示未安装，请更新 Test，退出旧版及其后台后重新检测。新版兼容 Node.js 24 和 26 的模块加载方式，已就绪的 Playwright 可直接复用。

安装包大小以各版本下载页为准。按需下载的组件另占磁盘空间。详见[安装、版本策略与验收记录](docs/e2e-workbench-refactor.md)。

### 从源码开发

在项目根目录使用 Node.js 24+、pnpm 10.26+、Go 1.27.3+。建议安装 FFmpeg 并确保可执行文件在 PATH 中，便于在系统 WebView 播放 H.264 录屏。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm e2e:smoke --headless
pnpm dev
```

自检在本机页面完成输入、点击、断言和截图，无需密钥。桌面左下角也有「浏览器自检」。想直接体验实际网页，可在工作台选择「表单填写」，切到「Playwright 脚本」后运行。示例访问公开网站，网站变化可能影响结果。

| 内置 ID       | 目标              | 检查内容                                 |
| ------------- | ----------------- | ---------------------------------------- |
| todo-add      | TodoMVC           | 新建 Test                                |
| todo-complete | TodoMVC           | 勾选完成状态                             |
| todo-filter   | TodoMVC           | 只显示未完成任务                         |
| web-form      | Selenium Web Form | 填写文本、选中 Two、提交并检查 Received! |
| checkboxes    | The Internet      | 调整并核验两个复选框                     |

## 工作台外观

打开「配置管理 → 运行设置 → 外观」。新用户默认使用「跟随系统」和「经典蓝」。可固定为「浅色」或「深色」，也可独立选择经典蓝、青绿、紫罗兰、暖砂或石墨。预览随明暗模式更新。用键盘时，按方向键移到目标选项，按空格确认。

- 侧栏的月亮或太阳按钮会固定到相反的明暗模式，保留配色。要重新自动切换，选「跟随系统」。点击「恢复默认」同时重置模式和配色。升级后会沿用原先保存的浅色或深色。
- 外观立即生效，桌面端和浏览器预览分别保存在本机。同一来源的窗口会同步，无需点击「保存设置」。外观不写入测试资产备份，也不改变执行环境、被测网页或截图。
- 工作台内的使用帮助同步配色和明暗。Midscene 原版回放沿用播放器的浅色与深色，切换时保留回放位置。打印手册始终使用浅色。

## 用例与批次

「端到端测试」左侧按项目、状态和类型筛选，中间编排步骤，右侧检查错误、用例结束截图、录屏、脱敏请求与历史。底部「执行步骤」按实际顺序展示耗时。点击某一步可固定证据，「取消固定」恢复自动定位。多行数据优先定位失败行。从「历史」打开上次通过的报告，或点「截图对照」对比两次结束截图。修复并保存后用「单条重跑」确认实际目标。

拖动分隔线调整宽高，键盘聚焦后用方向键微调，双击还原。用例树支持方向键、Home、End 和翻页键。小窗口用顶部的「用例 / 编辑 / 检查器 / 执行」切换分区。专注编辑可隐藏两侧和底栏，⌘ F 可直接返回筛选。

- 在侧栏「端到端测试」管理网页用例，在「接口测试」管理 HTTP 请求。已有用例按类型自动显示，项目和历史记录保持原样。⌘ K 全局搜索，⌘ F 筛选当前用例列表，⌘ S 保存，Esc 关闭弹窗。运行会保存本次选中的编辑内容。
- 旧用例自动归入「默认项目」，用例 ID、脚本和历史保持原样。左侧按项目组单行显示，悬停在用例上可看目标域名，点击组名或聚焦后按空格可展开或折叠。工作台会记住折叠状态。
- 点击「项目组」可新建顶层组。组名旁的「+」可继续添加子组，「…」可在当前组上方插入父级、改名、更换父级、在组内新建用例或删除空组。只有不含用例和子组的项目组才能删除。
- 桌面端在「新建项目组」或「管理项目组」中选择「独立配置 → 添加源码文件夹」，可将前端、后端、公共库等最多 16 个本机目录分别命名。通过「检查目录」核对可用性、项目类型及可读取的 Git 版本。需要手动触发时，取消「失败后自动在本机排查」。
- 子组默认继承最近一个独立配置或停用的上级。独立配置只使用本组目录。「停用排查」会解除本组关联，并阻止继续向上继承。悬停在项目组名称上可查看生效范围。移动用例后，新运行采用目标组配置。取消关联或删除空组会保留磁盘文件和历史结论。目录迁移或被替换后须重新选择。
- 用例名称右侧可更改所属组，保存后生效。勾选多条后点「移动」可直接批量归组，也可以移到「未分组」。整组勾选只包含当前菜单中该组及子组的用例。搜索时仅勾选匹配项，已有选择会保留，点「清空」可取消全部选择。
- 不勾选时运行当前用例。勾选多条后，按项目树顺序调度。在端到端测试的顶部工具栏或独立接口列表的「全选」右侧输入正整数设置并行数量，填 1 顺序执行。Chromium 默认 1，ego lite 默认 4，两者分别记住设置。实际并行数同时受批次设置、用例数和全局可用名额限制。每条实际执行的数据和自检各使用一个空间或窗口。并行数量越高，对内存、CPU、录屏编码能力和供应商限流的要求越高。
- 每条网页用例默认 180 秒，接口请求默认 30 秒，均不自动重试。单条失败时继续其他用例。「停止运行」或 `pnpm e2e` 的 Ctrl+C 会中断当前批次，取消剩余用例。运行中刷新窗口可恢复进度。并行 AI 测试可能同时消耗多份模型额度。

| 模式 | 执行方式 |
| --- | --- |
| 可视化 | 默认打开独立窗口，视口随实际窗口变化。优先使用稳定版 Chrome，Windows 还可使用 Edge，最后使用 Playwright Chromium。使用临时配置，逐条创建独立上下文。 |
| 无头 | Playwright Chromium，视口与屏幕均为 1920 × 1080，DPR 为 1，原始截图同尺寸。 |
| ego lite | 需安装 ego lite 并启用 ego-browser。每条并行用例独占一个任务空间（TaskSpace），使用该空间的初始页 p1。批次结束或停止后自动关闭本批测试空间，用户已接管的空间会保留。视口跟随实际窗口。 |

**ego lite 并行执行**支持 AI 操作、ego lite 脚本和 YAML 混合编排。在顶部选择「ego lite」，勾选 4 条用例，点击「并行运行 4 条」，即可在 ego lite 中看到 4 个独立空间。空间名为「Test · 空间 1 · 批次 ID」等，编号与执行日志和报告对应。全局并行数至少为 5 时，批次并行数填 5 且勾选 5 条会创建 5 个空间。超过并行数的用例会复用最先空出的空间。填 1 时整个批次共用一个空间。截图、录屏和回放按用例保存。运行中刷新可以恢复浏览器模式、选中项和进度。

**ego lite 使用本机浏览器环境**。不同空间使用同一浏览器配置时，访问同一站点仍可能共享 Cookie、登录状态和本地存储。请使用专门的测试账号和无敏感信息的页面，避免并发修改同一份数据。需要独立浏览器上下文时请选择可视化或无头 Chromium。三个内置 TodoMVC 示例在原网址运行时，每条用例使用各自的临时待办列表，保留个人浏览器里已有的待办。复制出的用例、自建用例、外部 YAML 和改过目标网址的用例仍使用站点原有存储。

## 导入与导出测试用例

在「端到端测试」或「接口测试 → 独立接口」列表上方，桌面端和网页预览都支持导入、导出 UTF-8 编码的 JSON 或 CSV 文件。每个文件最大 32 MB。网页预览使用浏览器本地存储，空间不足时请分批导入或改用桌面端。

- 点击**导出用例**，选择当前用例、已勾选的用例或当前列表的全部用例。已勾选范围包含被搜索条件隐藏的用例。导出只包含已保存的版本，需带上当前修改时请先保存。JSON 适合在工作台之间传递，CSV 方便用表格编辑。两种格式都保留项目路径、AI 步骤、Playwright 和 ego lite 脚本、YAML、接口配置、测试数据及引用的公共步骤。
- 点击**导入用例**，选择文件后预览并勾选要导入的用例。超过 30 条时可按名称、分组、网址或请求方法筛选，筛选和翻页都会保留勾选。「端到端测试」仅列出并导入网页用例。含多种类型的文件可以在「独立接口」中导入，导入后分别显示在对应列表。默认在新的「导入用例」项目组下还原分组层级，也可将所选用例直接放入指定项目组或「未分组」。每次导入都会创建独立副本，重建公共步骤引用，不覆盖已有用例。文件校验失败时整批不写入。
- 在「端到端测试」的导入窗口点击**下载 CSV 模板**，填写「用例名称」「目标网址」「操作步骤」「预期结果」四列即可导入 AI 用例。也支持英文表头 `name`、`url`、`steps`、`expected`，或以这四个字段组成的 JSON 对象数组。目标网址需以 `http://` 或 `https://` 开头。多行内容请放在同一单元格内。「接口测试」提供单独的 CSV 模板，执行模式填 api，接口配置按示例填写 JSON。

用例文件不包含网站账号绑定、钥匙串密钥、模型配置和运行历史。手写在脚本、请求体、测试数据等处的内容仍以明文保存，分享前请检查。导入不会执行用例，运行前请核对脚本、目标站点以及目标项目组的权限和认证配置。

## 接口测试

打开「接口测试」后，首次默认显示「调用动线」。每条已保存的端到端用例都有对应条目。切到「独立接口」可手动调试或从文档生成独立用例。两个视图共用环境、钥匙串认证、任务中心、运行历史与失败诊断。

### 从端到端用例生成调用动线

1. 在「端到端测试」保存并运行 AI 操作、浏览器脚本或 YAML。也可以在「接口测试 → 调用动线」选中对应条目，点击「运行来源用例」。已有记录使用「重新生成」。两者都会在确认后**实际执行已保存的网页操作**，数据驱动用例会执行全部数据行，可能修改业务数据或消耗模型额度。
2. 默认仅记录实际入口站点的 Fetch 和 XHR。前后端分离时，先打开该条目的「站点范围」，每行添加一个明确允许的后端站点，例如 `https://api.example.com:8443`，最多 16 个。不能包含路径、账号、通配符或查询条件。修改范围后需重新生成。切换项目或入口站点会清除附加站点。录制使用实际站点，运行时可按「环境管理」中的映射切换目标。
3. 运行结束后按请求发起顺序查看页面步骤、方法、路径、状态码和耗时。重复请求分别保留，步骤依据发起时间关联最近开始的页面操作。每个数据行独立生成，单行重跑会保留其他行的最新动线。早期历史没有采集记录时需重新运行。无可用调用、采集失败或超过 200 次调用上限会明确标记。来源未通过时，列表仅包含实际观察到的部分，请先检查完整性。
4. 点开各调用填写路径参数、查询参数、JSON 测试请求体和所需认证，可先「发送请求」调试，再点「保存调用」。采集到成功状态时默认断言相同状态码，否则默认接受 2xx。可添加 JSON 字段与耗时断言，取消勾选可停用不参与回归的调用。未补齐必填项不能运行。来源用例、项目、数据行、实际站点和调用顺序结构一致时，重新生成会复用已保存的测试配置。
5. 点击「运行动线」或勾选多条动线，核对每个实际目标和写入操作后确认。**这一步只执行 HTTP 请求**，无需浏览器、模型或网页登录状态。同一条动线按顺序执行，失败后跳过余下调用。不同动线可并行，受全局上限约束。在任务中心可停止，在失败诊断可手动重跑失败调用，保留原批次站点。重跑不重复已通过的请求，也不执行先前跳过的调用。需要完整复测时请重新运行整条动线。
6. 「保存为套件」按来源用例保存清单，运行时解析每个来源所有当前数据行的最新动线。存在缺失、过期或不完整记录时请先更新来源。端到端、动线和独立接口分别建套件。动线套件和独立接口套件都需逐批确认，不能定时自动发送。

采集跳过静态资源和识别出的认证相关请求。绑定网站账号的用例在登录步骤结束后才开始记录。采集文件不保留浏览器 Cookie、请求头、请求体、响应正文或查询参数值。数字、UUID、编码值等路径段会转成必填占位符，普通英文路径段和参数名仍可能含业务标识，请用测试数据。采集不会自动复用登录态或把前一步响应传给后续请求。

采集摘要和调用记录属于本机运行历史。手填参数、请求体和断言配置另存于工作区 `api-flows/`，属于明文测试数据。密钥请只在「认证」中保存。删除来源用例会移除其动线配置并保留历史。附加站点、动线输入和历史不随用例文件或资产备份移交，恢复动线套件后需重新配置和生成。Agent CLI、MCP 不提供动线录制、查询或执行权限。

### 独立接口

在桌面端打开「接口测试 → 独立接口」，点击「导入接口」读取文档，或点击「新建」手动填写请求。HTTP 请求由本机 Go 服务执行，不启动 Playwright、ego lite 或 AI 模型。仅使用独立接口可跳过 Chromium 安装和浏览器自检。网页预览可编辑和保存本地接口用例，导入 OpenAPI / Swagger 文档、调试、执行与钥匙串操作需要桌面端。

### 导入接口文档

1. 选择 JSON 文档地址、本地 JSON 文件或粘贴 JSON。地址需直接返回规范，例如 `https://example.com/v3/api-docs`、`/v2/api-docs` 或 `/swagger.json` 对应的完整 HTTP(S) 网址。Swagger UI 展示页需换成底层 JSON 地址。私有文档可下载后从文件导入。
2. 点击「解析并预览」。支持 Swagger 2.0、OpenAPI 3.0、3.1 和 3.2 常用字段。解析文档内部 `$ref`，不加载外部引用。远程导入只读取所填文档地址，导入过程不会调用文档中的业务接口。单份文档上限 8 MB，最多 5,000 个操作。
3. 核对所属项目组、基础地址和各接口的单独地址。文件和粘贴文档仅声明相对地址时，需要补齐基础地址。编辑基础地址会覆盖本次选中接口的单独地址。按标签、名称、方法或路径筛选，勾选分组或单个接口。筛选和翻页保留已选项。
4. 点击导入。按首个标签在选定项目下创建或复用子组，无标签的接口直接放在选定项目中。同一组、方法和地址已存在的用例会跳过，保留手工修改。缺失必填参数、必填 JSON 或数组元素中的必填属性时，先保存为「待补充」，补齐后才能发送或运行。文档要求暂不支持的认证方式或多种认证组合时，需在「认证」中核对并重新选择。暂不支持表单、文件上传和完整响应 Schema 校验。

### 手动调试、认证与断言

- 可选 GET、POST、PUT、PATCH、DELETE、HEAD 或 OPTIONS。地址示例为 `https://api.example.com/orders/{id}`，在「请求参数」填写 `id` 的值和查询参数。路径值自动编码，重复查询参数会保留。「请求头」填写非敏感字段。「请求体」支持 JSON 语法检查和格式化，默认使用 `application/json`。GET 和 HEAD 不发送请求体。
- 先选择调试环境，再在「认证」选择无认证、Bearer Token 或 API Key。Bearer 只填令牌，API Key 同时指定请求头名。点击「保存密钥」后才生效。密钥按工作区、项目组、实际目标站点、认证方式和请求头名存入本机钥匙串。相同配置共用一份密钥，切换站点或移动用例后重新匹配。删除密钥会影响同组中共用此配置的其他用例。用例、版本与资产备份包含编辑内容，请勿在地址、普通参数、请求体或断言中填写凭据。
- 在「断言」可检查 HTTP 状态码、JSON 字段存在、JSON 字段值相等或响应耗时小于指定毫秒数。例如 `data.list[0].id` 存在且 `code` 等于数字 `0`。字符串可用 JSON 双引号标识，如 `"0"`。全部启用的检查通过才算成功。导入采用文档声明的成功状态码，未声明时接受 2xx。多个允许的状态码可用逗号分隔。
- 「发送请求」先展示实际地址，确认后用当前编辑内容调试，不要求先保存。可取消请求、查看响应正文、响应头和逐项断言。默认超时 30 秒，最多 60 秒，JSON 请求体上限 2 MB，响应读取上限 4 MB。不会自动重试或跟随重定向。写入请求可能修改数据，停止请求无法撤销服务端已完成的操作。
- 「运行接口」会保存当前参与运行的修改。勾选多条后可设置并行数、保存为套件，在运行前确认实际站点。接口默认顺序执行，和网页批次共享全局并行上限。接口与网页可放在同一项目，需分开建套件和运行。任务中心可停止批次，失败诊断可按原目标站点手动重跑失败项。运行报告保留方法、脱敏地址、状态码、耗时、响应大小、断言结论和失败类别，不保存请求体、响应正文、请求头、响应头或路径参数和查询参数的值。静态路径和用例名称仍可能含业务信息，分享前请检查。
- 接口调试和执行仅通过桌面端显式确认。Agent CLI、MCP 不读取或执行接口用例，也不提供接口密钥管理。升级后如提示后台版本不支持，请在已有任务完成后关闭旧客户端，等待后台退出再打开。

### 验证网页与接口响应一致

在「接口测试 → 调用动线」选中一条 Playwright 脚本来源用例，点击「联合验证」。可从动线中选择同站点的固定路径调用，带入方法、路径和成功状态码。例如填写点击元素 #search、请求方法 GET、路径 /api/orders、状态码 200、JSON 字段 data.list[0].title 和结果元素 #order-title。核对预览并点「追加到脚本」，调整后再保存。运行时会先监听响应，然后点击指定元素，检查状态码并等待目标元素的文字与字段值一致。请求只匹配点击时网页所在站点、方法和路径，忽略查询参数，取第一条匹配的响应。字段支持文本、数值和布尔值。

组合检查不会额外发送请求，也不使用独立接口用例的钥匙串凭据。页面点击仍可能修改数据，建议先用测试环境验证。已有独立接口用例仍与网页用例分批执行。

## 日常回归

1. 在「端到端测试」或「接口测试」跨项目勾选，点击「保存为套件」。筛选保留已有勾选，隐藏数量旁可查看全部已选。也可以在「测试套件」新建、复制或编辑清单，用上下箭头调整顺序。网页与接口分开组织，「全部加入」只包含当前类型且符合筛选条件的用例。套件只引用已保存的用例 ID，同一个用例可加入多份清单。移组不影响成员关系，新增用例要手动添加。删除前会提示受影响的套件，删除后需在对应套件中移除失效项才能继续运行。
2. 在「环境管理」新建环境。每个环境可添加多组原站点和目标站点。站点只填 HTTP(S) 协议、主机和可选端口。默认端口与省略端口等价。将 `https://dev.example.com` 映射到 `https://test.example.com:8443`，入口 `/order%2Fdetail?id=123&id=4#form` 会逐字保留。工作台只切换入口网址，YAML 的 `web.url` 优先，脚本内部跳转及页面重定向不改写。
3. 选择套件的默认环境、浏览器和并行数。点「运行套件」核对实际地址，可临时切换环境或选择「用例原址」。未覆盖的站点必须补充映射或逐一确认保留原址。已绑定网站账号的用例不能跨站点运行。运行前检查不会读取账号密码，提交时服务会重新验证条件。套件和重跑使用已保存的内容，未保存修改需先保存。
4. 在「失败诊断」查看新增失败并核对证据。修复后可单独重跑一条失败记录，或「仅重跑失败项」。套件卡片的最近结果取整套执行，部分重跑不会覆盖它。

网页预览使用浏览器本地存储，可编辑用例、清单、环境，预览目标地址。执行测试、录制、管理录屏、导出报告和读取本机历史请用桌面端。CLI 和 MCP 仍可按已有用例 ID 运行，环境选择和套件管理在桌面端完成。

### 定时运行网页套件

在桌面端打开「测试套件 → 定时运行」，按本机时间选择每天、周一至周五或每小时。先核对套件默认环境、每条入口网址、并行数和模型，再勾选同意并确认启用。默认关闭。定时运行可能登录网站、写入业务数据或产生模型费用。站点必须全部映射，选择「用例原址」时沿用每条用例的入口网址。接口请求仍须逐批手动确认。

工作台窗口打开时检查当前分钟，只从确认后的下一个有效时间点执行。关闭窗口、休眠或同一套件仍在运行时，错过的执行不会补跑。用例、公共步骤、目标、模型、录屏策略或实际并行数改变后，下一次检查会暂停计划并提示重新核对。「任务中心」可查看本次服务运行期间的定时通知，执行记录仍保存在历史中。点击套件上的时间可调整或关闭计划。没有注册系统级后台任务。

## 全局搜索

点击侧栏「全局搜索」，或在任意工作台页面按 **⌘ K / Ctrl+K**。用 ↑ ↓ 选择，回车定位，Esc 关闭。从搜索结果打开用例时，工作台会跳转到对应的「端到端测试」或「接口测试」菜单。⌘ F / Ctrl+F 只筛选当前菜单的项目树。两个菜单分别保留勾选项和正在编辑的用例。切换同一菜单中的用例前，工作台会确认是否放弃未保存的内容。

- 范围包括已保存的用例、项目组、草稿、运行中的任务和历史记录。选择项目组时包含其子组。选择「运行记录」或「草稿」可进一步筛选状态。每页 30 条。
- 多个词用空格分隔，必须同时命中同一条记录，英文忽略大小写。可搜名称、网址、中文步骤、预期、脚本、YAML、项目路径、ID、失败原因、模型名、浏览器、来源和本机日期。例如 `结算 断言`、`2026-12-26 无头`、`12/26`、`登录 录屏`。名称与 ID 命中优先，同等相关时新记录在前。
- 批次按用例返回。点击历史结果展开对应的用例和命中步骤，进行中的任务进入「任务中心」。按 `截图`、`回放`、`录屏` 或 `生成脚本` 可以找有对应附件的记录。打开搜索时使用历史摘要，仅对当前页的失败记录读取错误说明。输入关键词后按批次建立全文索引，搜索不解析附件内容。只读本机数据，不请求模型，不检索钥匙串或供应商密钥。升级前缺失项目快照的旧记录，在桌面端按同 ID 用例的当前项目归组，原始报告保持不变。
- 纯网页预览仅搜索预览用例和项目组。Agent 接口按项目过滤后再匹配、统计和分页，能看到的字段少于桌面端。

## 任务中心与质量分析

桌面端、`pnpm e2e`、Agent CLI 和 MCP 可同时提交多个批次。工作台在「运行设置」配置共享的**全局并行数**，即使接入开关关闭也生效。首次使用桌面端时沿用已有两种浏览器设置中的较大值，未设置时默认 4。批次提交时锁定本批上限，空出的名额在有等待用例的批次间轮转。调低全局上限时让正在执行的用例正常结束，调高时按各批已有的并行上限补位。等待调度不占用单条用例的 180 秒预算。

「任务中心」列出来源、进度、并行占用和历史批次。停止只影响指定批次。关闭桌面窗口、退出 Agent CLI 或断开 MCP 后，已提交的任务继续。同一工作区通过文件锁共用一个后台进程。Windows 使用仅限本机当前用户的命名管道，macOS 使用私有 Unix Socket。没有客户端连接和活动任务约 60 秒后退出。异常退出后，下次启动保留已完成结果，未完成项标记为「已中断」，不会自动重放操作。升级后台代码后请等已有任务结束并关闭旧客户端，待旧服务退出后重新打开。

运行历史、任务中心的已结束批次、诊断基准和统计结果按每页 30 条加载。活动任务实时显示，历史详情在选中后读取。`summary.json` 是按批次生成的摘要缓存，损坏或与原始结果不同步时会从 `result.json` 重新生成。旧报告没有的步骤状态、录屏或站点不会被推测补齐。

### 源码排查

1. 桌面端和定时任务在保存原始结果后，对已启用自动排查的分组失败项执行本地检索。按用例实际运行行分别记录结果。扫描独立于执行名额，排查本身不消耗模型额度。浏览器预览没有这项文件访问能力，Agent、MCP、CLI 不提供源码排查数据，也不会触发自动扫描。
2. 在「执行结果」「失败诊断」或「测试报告」展开「源码排查」。先核对失败步骤、HTTP 状态和请求耗时，再看最多 5 个相关位置。排序依据包括路由与请求方法、控件文案、选择器、异常堆栈、字段路径和可识别的业务错误码。命中只代表关联，需核实实际部署版本和日志。证据不足、目录不可用、检索截断或执行环境问题会单独说明。
3. 点「查看关联源码」在本机只读查看高亮行。文件内容或目录关联发生变化后，点「按当前源码重新排查」，用原项目组目前的配置补查并保留旧记录。补查只用已保存的运行证据，无法恢复当时的工作区或响应正文。新接口失败可依据小型 JSON 响应中的规范错误码做一次本机匹配，响应正文和该临时线索均不写入运行记录。
4. 可选「AI 深入分析」。先检查当前模型、供应商地址、错误摘要和待发送的代码，取消勾选无关片段。仅点击「确认发送并分析」才会发送本次预览的摘要和选中片段，可能产生费用。更换模型或修改源码后需再次预览。分析失败保留本机结果。AI 的根因推测、修复方案和复测建议需人工确认，工作台不会修改源码。

目录配置仅存在本机工作区的独立配置项中，用例文件和资产备份不包含这些目录。每个批次的排查记录单独存入 `runs/<批次 ID>/source-diagnosis.json`，保留分析时间、可用版本、工作区状态及命中文件摘要。清理录屏不删除排查记录。索引仅驻留内存，跳过符号链接、隐藏文件、常见凭据、依赖和构建产物。单文件上限 512 KiB，单次扫描最多 64 MiB、12,000 个候选文件、60,000 个目录项，检索预算 20 秒。大型仓库建议只关联相关模块。自动脱敏无法识别所有业务信息，请在外发前人工核对。

### 失败诊断

- 先看「新增失败」，再看「持续失败」「恢复通过」「首次执行」或「全部」。自动基准采用本次执行之前最近一次可比结果，也可选定基准批次。只匹配用例 ID、实际站点、浏览器和执行模式，单独提示用例版本或模型变化。缺站点的旧结果只与缺站点记录互比。临时 YAML 以绝对路径的摘要标识，旧的顺序编号不参与比较。
- 新运行记录每步开始时间、耗时、状态与错误。分类优先看执行阶段，脚本断言中的业务状态码 403、429 不会单凭数字归为模型故障。「定位步骤」展开出错用例，「失败录屏」跳到失败步骤结束前 3 秒。「最近通过」跨页定位同一用例。若无法将最终错误唯一关联到步骤，页面提示定位信息不足，录屏从头播放。包含 `continueOnError` 或命名结果的 YAML 保留完整任务执行语义，按任务记录。
- 「截图对照」默认对比最近通过时的结束截图，指定基准后可对比该批次截图。同尺寸截图可选择通道容差并标记差异像素，动态内容也会标红。此操作供人工复核，不修改测试结果。
- 重跑使用当前保存的用例和模型，保留原执行的浏览器和目标站点，即使映射已改动。确认页会提示版本、模型变动。旧批次未记录站点时须确认使用当前地址。已删除的用例、原站点变更、失效的数据行或无法安全复用的账号会阻止重跑。重跑可能再次产生费用或网站写入。

网页用例失败后，点「修复建议」可以对照失败步骤、截图和本地规则给出的排查建议。如果最近通过的内容可从版本记录准确还原，可以载入对应字段。检查并编辑后点「提交审核」，在「用例草稿」核对差异并接受，最后按原站点重跑。生成建议时不会请求模型、自动修改用例或启动测试。

### 稳定性与 AI 用量

从「质量分析」分组打开「稳定性」或「AI 用量」，可查看近 7、30、90 天或全部历史。「稳定性」按同一用例及数据行、版本、实际站点、浏览器、模式和模型分组，通过与失败之间至少切换两次才列出。未完成或关键条件缺失的记录不作为稳定性样本。「AI 用量」按用例、项目或模型汇总 AI 用例的累计执行耗时、回放中记录的 Token 及重新规划次数。缺少用量的记录不会估算，统计不等同于供应商账单。

## 网站账号（选填）

1. 在桌面端把「目标网址」设为实际登录页。YAML 声明的 web.url 优先。点击网址旁的「网站账号」，同时填写授权测试账号和密码，点「应用」并保存用例。留空时沿用原有流程。
2. 工作台在执行 AI 操作、浏览器脚本或 YAML 前，先在本机查找同源、单步、可唯一识别的账号密码表单并尝试提交一次。用例从登录后的操作开始写，建议在预期结果中核对目标页面或当前测试身份。密码框消失只代表流程可以继续，实际登录结果要用断言验证。需要验证码、二次验证、跨站单点登录或多步表单时请勿使用此选项。
3. 保存后只显示配置状态，再次打开可替换或移除。账号和密码保存在本机钥匙串，按工作区、用例与网站来源（协议、主机、端口）绑定。切换来源须重新输入或移除。移动项目组保留配置，复制用例、导出 YAML 和独立 --yaml 文件均不携带登录信息。删除用例时清理对应条目。CLI 使用 --case 执行已保存的用例时自动读取同一配置。
4. 开发版、构建版和命令行程序的签名可能不同。切换程序时，macOS 可能再次请求钥匙串授权。请核对请求来源。等待约 30 秒仍无法读取时，该条用例会停止，其他用例可继续运行。使用构建版时也可以直接运行同一程序的命令行入口 `build/darwin-arm64/Test.app/Contents/MacOS/Test e2e --case 用例ID`。

登录阶段不录像、不调用模型，提交失败会停止当前用例。密码不会作为命令行参数、环境变量或提示词传入。登录后网页呈现的账号名称和业务数据可能出现在截图、报告或模型请求中。请只在受信任的网站与脚本上使用专用测试账号，优先选择 HTTPS。ego lite 各空间仍可能共享同站点登录状态，多个不同账号同时测试时请选 Chromium。网页预览不接收账号密码。

## 三种网页用例写法

### AI 操作

每个非空行执行一次 Midscene act，最后执行一次预期断言。用具体控件名称和可见选项，尽量每行一个动作。

```text
在 Text input 中输入 Test
在 Dropdown (select) 中选择 Two
点击 Submit 提交表单
```

预期结果可填写「页面显示 Form submitted 和 Received!」。精确匹配单个可见原生下拉框及选项时，工作台直接调用 selectOption 并核对选项文本和值。此步无需模型规划，仍有选择日志和截图。自定义组件、复合指令或无法唯一识别的控件交给 Midscene。禁用选项、多个同名选项或结果不一致时会给出错误。

遇到 **planning cycle limit** 表示同一个操作多次重新规划后仍未完成。该限制与用例总超时分别生效。先看运行日志与回放，检查控件是否可用、操作是否反复，再拆分步骤或改写为脚本。确实需要更多规划轮次时，可以在 .env.local 中设定正整数 MIDSCENE_REPLANNING_CYCLE_LIMIT。留空保留 SDK 的模型默认值。更高的上限可能增加耗时和费用。

### 浏览器脚本

自动打开目标网址。编辑器接受 JavaScript 或可擦除类型标注的 TypeScript 函数体。只运行自己信任的本机代码，脚本具有本机进程权限。

- Playwright 脚本可用 page、expect、test、context。运行完成后，工作台会根据可识别的 AI 操作生成 Playwright 草稿。可在报告中查看或在编辑器中载入最近成功的脚本。检查定位、坐标和断言，补齐无法转换的步骤后再运行。
- ego lite 脚本独立保存，可使用 ego-browser 的 page 及 Node assert，不能直接使用 Playwright 定位器。切换浏览器会切换对应脚本。

```ts
await page.locator('#my-text-id').fill('Test')
await page.locator('select[name="my-select"]').selectOption({ label: 'Two' })
await page.getByRole('button', { name: 'Submit' }).click()
await expect(page.getByText('Received!', { exact: true })).toBeVisible()
```

### YAML

切到「YAML」可从中文操作生成脚本、编辑、导入或导出 .yaml 和 .yml 文件。支持 Midscene 的 tasks / flow 结构，目标可用 web.url 或上方网址指定。模型和浏览器由工作台控制。文件上限 512 KB，不支持 YAML 引用和环境变量插值。包含 aiAct、aiAssert 等操作时需要模型。仅使用 sleep、javascript、recordToReport 等本地步骤时无需密钥。

```yaml
web:
  url: https://www.selenium.dev/selenium/web/web-form.html
tasks:
  - name: 表单填写
    flow:
      - aiAct: 在 Text input 中输入 Test
      - aiAct: 在 Dropdown (select) 中选择 Two
      - aiAct: 点击 Submit 提交表单
      - aiAssert: 页面显示 Form submitted 和 Received!
```

## 公共步骤、测试数据和版本

- AI 和 YAML 用例的「可视化步骤」支持按任务拖动或用上下箭头排序，逐步编辑操作、等待时间、等待条件和断言。复杂 YAML 操作可保留并移动，内容请在源码中编辑。简单 AI 操作加末尾断言仍保留 AI 写法。添加中间断言或等待时会提示转换成 YAML，重排含注释的 YAML 前也会提示。应用后仍须保存。
- 在用例编辑区打开「公共步骤」，按当前模式维护 AI 操作、Playwright 或 ego lite 脚本。插入会生成一行 `{{step:ID}}` 引用，脚本中显示为注释，YAML 写为独立的 `- aiAct: "{{step:ID}}"`。工作台执行时展开最新内容。步骤不允许嵌套，仍被使用的步骤不能删除。导出到外部执行前请先把工作台专用引用和变量替换为具体内容。
- 「测试数据」接受非空 JSON 对象数组或带唯一表头的 CSV，数据不超过 512 KB，值为文本、数字或布尔值。CSV 的值保留为文本。清空数据即可恢复单次执行。每行独立调度，按内容标识，同一批数据换序后仍可对比，重复内容按出现顺序区分。
- 例如添加 `[{"keyword":"苹果"},{"keyword":"柠檬"}]`，AI 操作或 YAML 文本写 `输入 {{data.keyword}}`，Playwright 脚本可写 `await page.getByRole('searchbox').fill(data.keyword)`。ego lite 脚本也可使用 `data`。入口地址请用环境映射，YAML 的 `javascript` 不插入数据变量。
- 修改并保存用例后，可在「版本记录」选择旧版本并逐字段对照。恢复到编辑区时保留当前项目和账号，手动保存才生效。如果旧版本和当前用例分别属于网页与接口两种类型，可在对应菜单中创建未保存的副本，原用例保持不变。版本保存用例原文，引用的公共步骤按最新内容解析，不保留钥匙串凭据。删除用例也会移除其版本记录。请勿把密钥、真实密码或敏感数据写入用例、公共步骤或数据文件。
- 桌面端点「录制操作」在独立浏览器手动操作，结束后得到可编辑的 Playwright 脚本。仅采集入口站点主页面的点击、勾选、选项、回车和输入框定位，不录入输入值。请补齐测试数据与断言并审核后再保存。录制对网站的操作真实生效，不使用已绑定账号，不支持弹窗、跨站页面和 iframe。

## 模型和密钥

AI 操作、断言、协议检测和模型测试会请求选定的供应商，可能产生费用。运行 AI 用例会向该服务发送指令与页面截图。协议检测、模型列表和能力测试由用户主动触发。命令行默认沿用桌面选择。

**环境变量模式**可在项目根目录新建 .env.local，已有文件直接编辑，避免覆盖原有密钥。模板见 [.env.example](.env.example)。系统环境变量优先，其次为 .env.local 和 .env。`pnpm e2e` 运行和模型检测使用本次终端的配置，临时环境变量不会写入常驻服务。桌面端和 Agent 共用服务启动时的环境，读取文件配置时会重新解析 .env.local。

```dotenv
MIDSCENE_MODEL_BASE_URL=https://api.deepseek.com
MIDSCENE_MODEL_API_KEY=
MIDSCENE_MODEL_NAME=deepseek-flash
MIDSCENE_MODEL_FAMILY=deepseek
MIDSCENE_MODEL_PROTOCOL=openai-chat
MIDSCENE_REPLANNING_CYCLE_LIMIT=
```

**自定义供应商**在「模型配置」中添加，可直接套用 DeepSeek 预设。填写接口根地址和密钥，手动输入多个模型 ID 或从 /models 获取。确认模型类型，按需检测协议，分别检查接口连通、视觉理解和元素定位。支持 OpenAI 兼容聊天协议和兼容 GPT 模型的 Responses。此版本中 Responses 仅开放给 gpt-5 和 gpt-6 类型。供应商密钥写入本机钥匙串，修改接口地址时需重新输入。切换模型不会改写 .env.local。规划上限对两种来源都生效。

.env 中的 VITE_APP_TITLE、VITE_APP_PORT、VITE_API_BASE_URL、VITE_ENABLE_DEBUG 均属于公开前端配置。请勿将密钥写进 VITE_*、用例、脚本、网址或报告。

## 本机命令行

`pnpm e2e` 供本机操作者直接使用，支持临时 YAML 和模型覆盖。向 Agent 提供访问时请用下文的 `pnpm agent` 或 MCP。

```sh
pnpm e2e --list
pnpm e2e:smoke
pnpm e2e:smoke --browser ego
pnpm e2e --mode script --headless --workers 5
pnpm e2e --case web-form --mode script --browser ego
pnpm e2e --browser ego --mode script --case todo-add,todo-complete,todo-filter,web-form
pnpm e2e --browser ego --mode script --case web-form,checkboxes --workers 1
pnpm e2e --browser ego --workers 4 --yaml ./a.yaml --yaml ./b.yaml --yaml ./c.yaml --yaml ./d.yaml
pnpm e2e --yaml ./form.yaml --yaml ./second.yaml --workers 2 --headless
pnpm e2e --yaml ./steps.yaml --url https://example.com

# 以下操作可能产生模型费用
pnpm e2e --check-model --model env
pnpm e2e
pnpm e2e --headless
pnpm e2e --case todo-add --case todo-filter --model env
pnpm e2e --case web-form --mode ai --model deepseek-flash
pnpm e2e --case web-form --mode yaml --browser ego
```

不指定用例时执行库中仍然存在的内置示例，使用已保存的模式。--model 接受 env、唯一模型 ID 或「供应商ID:模型ID」。--mode、--model、--workers 仅覆盖当次运行。--yaml 文件不会写入用例库。ego lite 只支持可视化，未指定 --workers 时默认最多创建 4 个独立空间并行执行。--workers 可指定任意正整数，实际并行数还受用例数和全局并行数限制。Chromium 默认顺序执行。可用 --workers 1 强制顺序运行，命令行不改动工作台的并发设置。批次结束输出统计和报告路径。

## Agent 接入

### 开启与授权

1. 在「Agent 接入」勾选「开启 Agent 接入」。默认关闭时只开放环境检查。选择要开放的项目组，授权方式选「自定义」，默认只勾选查询与含子组。点击「保存设置」。未分组用例无法授权。
2. 根据需要勾选执行、草稿、付费 AI、网站账号、脚本、ego lite、截图。最近的适用规则生效，子组可以覆盖父级。在子组配置自定义规则、保留「含子组」并关闭「查询」，即可阻止整棵子树继承。跨组批次全部通过授权检查才会启动。缺少项目快照的旧批次和含不可见项目的批次不会返回给 Agent。
3. 「检测 MCP 连接」实际通过 stdio 握手、核对工具列表并调用只读环境检查。它不会提交测试或调用模型。选择 Codex、Claude Code、通用 MCP 或 CLI 可复制当前程序和工作区的接入配置。

工作台仅开放已保存的用例执行，草稿须人工审核。脚本权限涵盖 Playwright、ego lite 和 YAML 中的 JavaScript。脚本以本机进程权限运行，登录和页面截图可能涉及业务数据。只向可信客户端授权。项目规则约束工作台的 Agent CLI 和 MCP 工具，无法限制同时拥有本机终端、文件或完整桌面权限的程序。请用独立测试数据，勿在用例、网址、草稿或脚本中写入凭据。

工作台只向 Agent 返回脱敏的用例、草稿摘要、步骤类别及失败分类，不提供原始执行错误、模型配置、报告文件或视频。原始 PNG 须单独授权并按用例读取，最大 16 MB。调用审计保留最近 500 次操作的时间、来源、操作名、项目及结果，不保存搜索词和请求正文。关闭接入不会自动停止已提交任务。

### CLI 与 MCP 对照

根目录运行 `pnpm agent --help`。`--json` 供程序读取。构建版也可直接执行 `build/darwin-arm64/Test.app/Contents/MacOS/Test agent doctor --json`。项目附有 [midscene-workbench 技能](.agents/skills/midscene-workbench/SKILL.md)。

| Agent CLI（省略 `pnpm agent`）                    | MCP 工具           | 用途                                         |
| ------------------------------------------------- | ------------------ | -------------------------------------------- |
| `doctor`                                          | `get_environment`  | 检查服务、接入开关、依赖和模型配置状态       |
| `projects list`                                   | `list_projects`    | 项目树与有效权限                             |
| `search '结算 断言' --kind run --status failed`   | `search_workbench` | 统一搜索，条件可省略                         |
| `cases list --project ID --search 名称`           | `list_cases`       | 按项目或关键词列出用例                       |
| `cases get CASE_ID`                               | `get_case`         | 查看当前模式内容和版本                       |
| `drafts submit --file cases.json`                 | `submit_draft`     | 批量提交待审核草稿                           |
| `drafts list --project ID`                        | `list_drafts`      | 查看审核状态                                 |
| `smoke --headless`                                | `run_smoke`        | 本机免模型自检，ego 自检需指定已授权项目     |
| `run --case ID,ID --workers 2 --headless --async` | `run_tests`        | 运行指定用例，可换成 `--project ID` 执行整组 |
| `runs list --project ID`                          | `list_runs`        | 活动和历史批次                               |
| `runs status RUN_ID`                              | `get_run`          | 进度、结果、失败分类                         |
| `runs logs RUN_ID --follow`                       | `get_run_logs`     | 脱敏步骤，CLI 支持持续跟踪                   |
| `runs stop RUN_ID`                                | `stop_run`         | 仅停止有权限的 Agent 批次                    |
| `runs diagnose RUN_ID`                            | `diagnose_run`     | 分析失败和最近通过记录                       |
| `runs compare RUN_ID BASE_RUN_ID`                 | `compare_runs`     | 指定基准对比                                 |
| `runs retry-failed RUN_ID`                        | `retry_failed`     | 仅重跑失败用例，返回新的批次 ID              |
| `runs screenshot RUN_ID --case CASE_ID --json`    | `get_screenshot`   | CLI 返回 data URL，MCP 返回 PNG 图片         |

```sh
pnpm agent doctor --json
pnpm agent projects list --json
pnpm agent search '断言' --kind run --status failed --limit 10 --json
pnpm agent cases list --project default --json
pnpm agent smoke --headless --async --request-id "smoke-$(uuidgen)" --json
```

- 搜索支持 `--kind run|case|project|draft`、`--project ID`、`--status failed|passed|running|pending|canceled|interrupted|accepted|rejected`。MCP 示例为 `{"query":"断言","kind":"run","status":"failed","projectId":"default","limit":10}`。空查询可浏览记录。`step` 从 1 开始。搜索默认 50 条，其余列表与日志默认 100 条。`--offset` 从 0 开始，`--limit` 最多 500。按 `hasMore` 和 `nextOffset` 翻页。
- MCP 启动操作异步返回 `runId`，示例参数为 `{"caseIds":["CASE_ID"],"browser":"headless","workers":2,"requestId":"本次请求的唯一标识"}`。`caseIds` 和 `projectId` 二选一。`browser` 支持 `chromium`、`headless`、`ego`。使用当前模型，可能产生费用。CLI 默认等待终态，`--async` 只等提交。`runs logs --follow --json` 按行返回 JSON，最终以批次状态为准。
- 运行、自检和重跑均支持 `--request-id` / `requestId`，最长 128 字节。一个操作用一个新 ID，网络或进程断开后重发时保持相同参数和 ID。在原记录保留期间，CLI 和 MCP 共用去重结果。相同 ID 换参数会报冲突。服务不保存该 ID 的原文。
- CLI 退出码为 `0` 成功、`1` 同步测试失败、`2` 参数或配置错误、`3` 权限不足、`4` 同步测试已停止或中断、`5` 版本或请求冲突、`6` 运行环境缺失或被占用。异步提交成功不代表测试通过。

### 注册 stdio MCP

Windows 安装版和 ZIP 版可从桌面「Agent 接入」复制 PowerShell 命令或通用 MCP 配置。macOS 开发版先运行 `pnpm build`，在项目根目录按使用的客户端选择一条命令。自定义工作区建议用桌面生成的命令，确保 `MIDSCENE_WORKBENCH_HOME` 一致。不要在 MCP 参数里写模型密钥。

```sh
APP="$PWD/build/darwin-arm64/Test.app/Contents/MacOS/Test"
codex mcp add midscene -- "$APP" mcp
claude mcp add --transport stdio midscene -- "$APP" mcp
```

通用客户端将以下配置合并到现有 MCP 设置，把路径换成本机绝对路径。可执行文件以 `mcp` 子命令启动，标准输出只传输协议消息。连接后应能列出上表的 17 个工具。普通构建需要从应用所在项目找到 `e2e`、`node_modules` 和本机 Node.js。独立版请指定已安装的 `Test.exe` 或 `Test.app/Contents/MacOS/Test` 绝对路径。

```json
{
  "mcpServers": {
    "midscene": {
      "command": "/项目绝对路径/build/darwin-arm64/Test.app/Contents/MacOS/Test",
      "args": ["mcp"]
    }
  }
}
```

### 提交草稿

在已授权的项目中，把下列数组保存为 `cases.json`，执行 `pnpm agent drafts submit --file ./cases.json --json`。MCP 使用 `{"drafts":[…]}`。批量提交 1 至 100 条，单条最多 1 MB，CLI 文件最多 4 MB。

```json
[
  {
    "projectId": "default",
    "name": "检查示例页面标题",
    "url": "https://example.com/",
    "mode": "script",
    "script": "await expect(page).toHaveTitle('Example Domain')"
  }
]
```

`ai` 模式填写 `steps` 和 `expected`，`yaml` 填写 `yaml`，`script` 填写 `script` 或 `egoScript`。修改已有用例还需提供 `caseId` 和从 `get_case` 获取的 `version` 作为 `baseVersion`。桌面「用例草稿」可核对差异、编辑、保存、批量接受或拒绝。接受后才更新用例库，审核不会触发执行。版本变化、移组、删除或变更已绑定账号的网站来源时会阻止覆盖。

## 运行记录和回放

「执行结果」和「运行历史」可以打开应用内报告、截图、生成脚本、Midscene 原版回放和连续录屏。回放保留原版时间轴、步骤详情与播放控制，并将常用界面文字译为中文。网页原文、模型输出和部分技术字段保持原样。连续录屏支持拖动进度、跳转步骤、切换用例与倍速。旧记录只会显示当时实际生成的内容。

Windows 使用 `%APPDATA%\Midscene Workbench`，macOS 沿用原数据目录 `~/Library/Application Support/Midscene Workbench`，升级后可以继续使用已有用例和历史记录。可用 `MIDSCENE_WORKBENCH_HOME` 指定独立目录。workspace.json 保存项目组、用例与非敏感配置，runs 下按批次保存 result.json、index.html、截图、录屏及可用的 midscene.html。回放在隔离页面中打开，原文件不改写。截图、脚本、模型回复和视频可能包含页面业务数据，分享或归档前请检查内容。Playwright 录屏在本机转为 MP4，缺少 FFmpeg 时保留 WebM。ego lite 的连续录屏需要 FFmpeg，录制从打开目标页面后开始。

在「运行设置」选择保留全部录屏（默认）、仅保留失败录屏或关闭录屏，对新批次生效。可按开始时间与通过状态预览可释放的空间，确认清单后永久删除对应录屏，保留截图、日志和 Midscene 回放。录屏清单变动时需要重新确认。

在已结束批次的「执行结果」点击「导出报告」。脱敏 JSON 摘要仅包含状态、数量、耗时和失败分类。独立 HTML 及 JUnit XML 包含用例名和失败信息，HTML 还包含站点和步骤，分享前请检查。三种格式都不附带截图、视频或回放。

本机 `index.html` 随源码排查更新。导出 HTML 时「附带源码排查结论」默认关闭，勾选后附带最新排查的脱敏结论、目录别名、相对路径和行号，省略源码片段、绝对目录、方法名和 Git 信息。脱敏 JSON 与 JUnit 均不附带排查内容。原有用例名、步骤和错误信息仍可能涉及业务数据。

## 测试资产备份与恢复

「运行设置 → 导出备份」把项目、用例、套件、环境、公共步骤、并行数和录屏策略保存为本地 JSON。用例正文、接口配置、脚本和测试数据以明文保存，应妥善保管。备份会排除钥匙串凭据、网站账号绑定、模型配置、Agent 授权、定时计划、历史版本、草稿与运行证据。

「从备份恢复」首先显示数量和失效引用。确认来源可信后，在新项目组中创建独立副本，重建成员与公共步骤引用，同名套件和环境自动编号。原有项目和用例保留。勾选替换设置才会同步全局并行数与录屏策略。恢复后先核对脚本和站点，重新配置所需账号、接口凭据和权限。恢复本身不会执行用例。

## Windows x64 独立安装包

运行 `pnpm build:windows`，产物位于 `build/windows-amd64/`。Windows 上 MyGo 可自动准备 NSIS，跨平台生成安装程序时请将 NSIS 3 的 `makensis` 加入 PATH。只生成便携版可运行 `pnpm build:windows --skip-installer`。打包脚本会核对 x64 程序、执行脚本、版本清单与锁文件，再生成 ZIP 和 `SHA256SUMS.txt`。本地构建默认没有 Windows 代码签名，校验 SHA-256 可核对文件完整性。

在装有 Node.js 24+、npm、pnpm、Go 和 WebView2 的 Windows x64 机器上，从源码目录运行 `pnpm verify:windows`。验收会使用含中文和空格的临时目录、独立 npm 前缀与浏览器缓存，需联网下载组件。测试覆盖缺少 Node 时的桌面启动、依赖安装、CLI 和 MCP、浏览器自检、并行 YAML、取消、截图、录屏与本地模拟模型。安装了 Chrome 或 Edge 时，还会模拟 Headless Shell 损坏并验证备用浏览器。不会使用真实模型账号或修改日常工作区。

## macOS 独立安装包

在 macOS 项目根目录执行 `pnpm build:portable`。命令先将执行脚本、使用手册、版本清单和两套 npm 锁文件加入 MyGo 资源，再统一构建并签名，在 `build/portable/darwin-<架构>/` 生成 `Test.app` 和 `Test-<架构>.dmg`。构建时无需本机浏览器缓存。应用与 DMG 的预算分别为 25 MiB 和 10 MiB。此构建使用本机临时签名，分发给其他机器前还需 Developer ID 签名与 Apple 公证。

- 应用不含 Node.js、Playwright、Midscene、浏览器或第三方执行依赖。开发目录的环境文件、用户数据、历史与凭据不会被复制。
- 独立版用 `npm root -g` 查找全局 Playwright。用户点击安装或升级时执行 `npm install -g playwright@1.66.1`。更高版本先做兼容检查，通过则沿用，失败时提示手动处理。系统 Chrome 可用于可视化测试与录制，Playwright 的浏览器缓存按实际启用版本复用。
- YAML 基础组件与 Midscene 1.21.2 按各自锁文件通过 `npm ci` 安装到工作台数据目录的 `runtime/` 下，供各项目共用。新版本校验通过后切换，安装失败可继续使用此前的有效副本。安装期间不能启动新的浏览器任务或切换 Node。全局目录不可写时请改用可写的 npm 前缀，然后重新检测。
- 「运行环境」展示检测到的组件大小。外置组件和录屏仍会占用本机磁盘，统计不包含 npm 缓存、系统 Chrome 及其他浏览器版本。卸载应用不会主动删除全局工具、共享缓存或历史。
- 遇到 `[RUNTIME_MISSING]` 请回桌面端安装或修复提示的组件，`[RUNTIME_BUSY]` 表示安装或运行冲突。安装操作只在桌面端开放。旧后台运行期间可继续查看任务，使用新接口前请待任务结束并关闭旧客户端，约 60 秒后重新启动。

`pnpm verify:portable` 从 DMG 复制并验证应用，在临时 HOME、npm 全局前缀、浏览器缓存与工作区内安装依赖，默认复用开发机浏览器缓存的副本。`WORKBENCH_VERIFY_DOWNLOAD=1 pnpm verify:portable` 改用空缓存下载。两种验收都会访问 npm。检查使用测试专用 MyGo 窗口和镜像中的服务，覆盖首次启动、既有数据升级与截图对照，再用本地网页和模拟模型检查执行链。它们不会修改本机全局 npm 安装或实际工作区。

## 发布新版本

1. 将 `package.json` 中的 `version` 更新为递增的正式版本号。在 [CHANGELOG.md](CHANGELOG.md) 顶部添加 `## [版本号] - YYYY-MM-DD`，按「新增」「改进」「修复」等中文三级标题列出用户可见的变化。每条用短横线和空格开头。当前版本、发布日期或中文条目缺失时，独立版打包和发布会停止。
2. 执行 `pnpm release:check` 和下方开发检查。提交代码、版本号与日志，推送到 `main`。全量打包需要 macOS、NSIS 3 和项目的更新签名私钥。私钥默认位于用户配置目录 `~/Library/Application Support/mygo/update-keys/ttt-white-test/mygo-update.key`，可用 `MYGO_UPDATE_KEY_FILE` 指定其他路径。请在仓库外安全备份，切勿提交或传给前端。更换公钥会导致已安装的旧客户端无法验证后续版本。
3. 运行 `pnpm release:build`，在 `build/releases/v<版本>/` 生成四份安装包、各平台的更新清单和签名归档、可用的增量包及 SHA-256 清单。用 `pnpm verify:portable` 和 Windows 实机检查验证安装包。若 GitHub 限制了匿名查询，可向构建进程提供只读的 `GH_TOKEN` 来获取历史版本。
4. 从第二个正式版起，运行 `pnpm verify:update`。请将上一版和当前版的清单、签名归档及增量包分别放在对应版本的 `build/releases/v<版本>/` 目录。验收在临时目录用本机架构的 macOS 应用副本检查更新、安装并逐文件比对结果。有增量包时还会验证增量下载失败后能否改用完整包。已安装 Rosetta 的 Apple 芯片机型可以用 `GOARCH=amd64 pnpm verify:update` 验证 Intel 包。
5. 使用已登录且有发布权限的 GitHub CLI，执行 `pnpm release:publish`。脚本检查远端提交和本机构建记录，先创建草稿，核对每个附件的摘要后再发布 `v<版本>`。中断后可以对同一提交重试，已公开的版本不会被覆盖。GitHub 发布说明和客户端更新窗口共用该版本的中文日志。发布后执行 `pnpm verify:update --live`，使用 GitHub 的公开更新清单和下载地址再验收一次。

## 开发与检查

Go 应用源码和测试集中在 [backend/](backend/)，桌面、CLI 和 MCP 共用 [backend/main.go](backend/main.go) 入口。`go.mod` 和 `go.sum` 保留在根目录。在根目录执行 `go test ./...` 可检查整个模块，`go test ./backend` 只检查应用包。直接运行浏览器自检可用 `go run ./backend e2e --smoke --headless`。

`e2e/`、`runtime/` 和 `scripts/` 内的 `embed.go` 从各自目录嵌入共享资源，修改示例、模型规则或版本清单时只需更新原文件。`scripts/embed.go` 仅用于原生窗口测试。

工作台侧栏和浏览器标签页共用 [SVG 图标](public/mark.svg)。修改后可用 librsvg 重新导出 [MyGo 桌面图标](resources/icon.png)，保留四周各 100 像素的透明边距。

```sh
rsvg-convert -w 824 -h 824 --page-width=1024 --page-height=1024 --top=100 --left=100 public/mark.svg -o resources/icon.png
```

```sh
pnpm dev:web
pnpm generate
pnpm typecheck
pnpm lint
pnpm build:web
pnpm check:web-budget
pnpm release:check
node scripts/check-updates.mjs
node --test e2e/*.test.ts e2e/*.test.mjs
WORKBENCH_CAPTURE_HEADED=1 node --test e2e/manual-recorder.test.mjs
node scripts/check-workbench.mjs
WB_UI_VIDEO=1 node scripts/check-workbench.mjs
WB_UI_VIDEO=1 pnpm check:workspace
pnpm benchmark:workbench
pnpm benchmark:webview
go test ./...
go test -race ./...
WORKBENCH_REGRESSION_UI=1 MIDSCENE_API_UI=1 go test -race -count=1 ./...
go test -race -run TestSearch -count=1 ./...
MIDSCENE_API_UI=1 go test -count=1 -run '^TestAPI(Flow)?WorkbenchUI$' -v ./backend
WORKBENCH_INTEGRATION=1 go test -count=1 -race -run '^TestAPIFlow' -v ./backend
WORKBENCH_REGRESSION_UI=1 go test -count=1 -race -run '^TestRegressionWorkbenchUI$' -v ./backend
WORKBENCH_REGRESSION_UI=1 MIDSCENE_API_UI=1 WORKBENCH_INTEGRATION=1 WORKBENCH_EGO_INTEGRATION=0 go test -race -count=1 ./...
WORKBENCH_EGO_INTEGRATION=1 go test -count=1 -run TestEgoParallelIntegration -v ./backend
WORKBENCH_INTEGRATION=1 WORKBENCH_EGO_INTEGRATION=1 go test -count=1 -race ./...
pnpm build
pnpm build:portable
pnpm build:windows
pnpm verify:windows
pnpm benchmark:desktop
pnpm verify:portable
WORKBENCH_VERIFY_DOWNLOAD=1 pnpm verify:portable
```

`pnpm build:web` 自动检查首屏与异步分块体积，结果在 `build/web-budget.json`。`pnpm check:workspace` 覆盖多尺寸、主题、键盘、步骤证据和安装交互。`pnpm benchmark:workbench` 使用 Chromium，`pnpm benchmark:webview` 使用 macOS 系统 WKWebView 和 Swift 编译器。这两组测试需要先构建 Web。运行 `pnpm build:portable` 后可执行 `pnpm benchmark:desktop`，通过实际的 MyGo 绑定、独立版服务及隔离工作区测量。逐个运行基准测试，避免后台构建干扰五轮结果。

本次 5,000 条用例的桌面基准中，编辑 P95 为 35 ms，筛选 P95 为 51 ms，最多挂载 51 个节点。完整数据及测量限制见[性能实测](docs/e2e-workbench-refactor.md#交互实测)。

`scripts/check-workbench.mjs` 在临时 Chromium 上使用本地页面与模拟桌面接口，验证用例文件导入导出、套件、环境、1,000 批次分页与失败定位。设置 `WB_UI_VIDEO=1` 会使用 FFmpeg 合成本地测试视频校验跳转。

`TestRegressionWorkbenchUI` 在临时工作区用 Chromium 打开前端，通过私有管道调用桌面服务。另一组 Chromium 实际执行跨项目套件，验证入口映射、初次通过、业务 403 断言失败、截图对比、精确定位、单项重跑及恢复通过。设置 `WORKBENCH_REGRESSION_SHOTS=build/regression-check` 可以保留各阶段的实测截图。`TestTimedLocalDispatch` 用模拟时间与本机页面验证单次调度，不在用户工作区启用计划。

接口 UI 集成测试通过临时 Chromium、私有管道和本地模拟服务验证三种导入方式、调试、认证、批量执行和报告，使用临时工作区与内存密钥。`TestAPIFlowWorkbenchUI` 还会运行本地订单页面，检查调用顺序、参数补充、断言、套件和重新生成后的配置保留。

`pnpm dev:web` 仅提供浏览器预览和本地编辑。Go 绑定变化后运行 `pnpm generate`。集成测试使用本地页面和模拟模型，需安装 Chromium，启用 `WORKBENCH_EGO_INTEGRATION` 后还会打开 ego lite 测试空间。脱离源码运行时，macOS 使用 `pnpm build:portable`，Windows x64 使用 `pnpm build:windows`。
