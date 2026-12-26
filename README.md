# Midscene 桌面自动化测试工作台

在 Mac 上用中文步骤、浏览器脚本或 Midscene YAML 测试网页。桌面端和 CLI 共用 Go 服务、用例库、模型选择和运行记录。前端采用 MyGo、React、Tailwind CSS 和 shadcn/ui，Node 进程负责 Playwright Test 调度、Midscene 操作及回放。

## 第一次运行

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
| todo-add      | TodoMVC           | 新建 Midscene Test                       |
| todo-complete | TodoMVC           | 勾选完成状态                             |
| todo-filter   | TodoMVC           | 只显示未完成任务                         |
| web-form      | Selenium Web Form | 填写文本、选中 Two、提交并检查 Received! |
| checkboxes    | The Internet      | 调整并核验两个复选框                     |

## 用例与批次

- 在「测试用例」新建、复制或编辑用例。⌘ K 搜索，⌘ S 保存，Esc 关闭弹窗。运行会保存本次选中的编辑内容。
- 旧用例自动归入「默认项目」，用例 ID、脚本和历史保持原样。左侧按项目组单行显示，悬停在用例上可看目标域名，点击组名或聚焦后按空格可展开或折叠。工作台会记住折叠状态。
- 点击「项目组」可新建顶层组。组名旁的「+」可继续添加子组，「…」可在当前组上方插入父级、改名、更换父级、在组内新建用例或删除空组。只有不含用例和子组的项目组才能删除。
- 用例名称右侧可更改所属组，保存后生效。勾选多条后点「移动」可直接批量归组，也可以移到「未分组」。整组勾选包含所有下级用例。搜索时仅勾选匹配项，已有选择会保留，点「清空」可取消全部选择。
- 不勾选时运行当前用例。勾选多条后，按项目树顺序调度。在「全选」右侧输入正整数设置并行数量，填 1 顺序执行。Chromium 默认 1，ego lite 默认 4，两者分别记住设置。实际并行数取设定值和所选用例数中的较小值。单条用例和自检只使用一个空间或窗口。并行数量越高，对内存、CPU、录屏编码能力和供应商限流的要求越高。
- 每条用例默认 180 秒，不自动重试。单条失败时继续其他用例。「停止运行」或 CLI 的 Ctrl+C 会中断当前批次，取消剩余用例。运行中刷新窗口可恢复进度。并行 AI 测试可能同时消耗多份模型额度。

| 模式 | 执行方式 |
| --- | --- |
| 可视化 | 默认打开独立窗口，视口随实际窗口变化。macOS 优先使用已安装的稳定版 Chrome，缺少时使用 Playwright Chromium。使用临时配置，逐条创建独立上下文。 |
| 无头 | Playwright Chromium，视口与屏幕均为 1920 × 1080，DPR 为 1，原始截图同尺寸。 |
| ego lite | 需安装 ego lite 并启用 ego-browser。每条并行用例独占一个任务空间（TaskSpace），使用该空间的初始页 p1。批次结束或停止后自动关闭本批测试空间，用户已接管的空间会保留。视口跟随实际窗口。 |

**ego lite 并行执行**支持 AI 操作、ego lite 脚本和 YAML 混合编排。在顶部选择「ego lite」，勾选 4 条用例，点击「并行运行 4 条」，即可在 ego lite 中看到 4 个独立空间。空间名为「Midscene · 空间 1 · 批次 ID」等，编号与执行日志和报告对应。并行数填 5 且勾选 5 条时会创建 5 个空间。超过并行数的用例会复用最先空出的空间。填 1 时整个批次共用一个空间。截图、录屏和回放按用例保存。运行中刷新可以恢复浏览器模式、选中项和进度。

**ego lite 使用本机浏览器环境**。不同空间使用同一浏览器配置时，访问同一站点仍可能共享 Cookie、登录状态和本地存储。请使用专门的测试账号和无敏感信息的页面，避免并发修改同一份数据。需要独立浏览器上下文时请选择可视化或无头 Chromium。三个内置 TodoMVC 示例在原网址运行时，每条用例使用各自的临时待办列表，保留个人浏览器里已有的待办。复制出的用例、自建用例、外部 YAML 和改过目标网址的用例仍使用站点原有存储。

## 网站账号（选填）

1. 在桌面端把「目标网址」设为实际登录页。YAML 声明的 web.url 优先。点击网址旁的「网站账号」，同时填写授权测试账号和密码，点「应用」并保存用例。留空时沿用原有流程。
2. 工作台在执行 AI 操作、浏览器脚本或 YAML 前，先在本机查找同源、单步、可唯一识别的账号密码表单并尝试提交一次。用例从登录后的操作开始写，建议在预期结果中核对目标页面或当前测试身份。密码框消失只代表流程可以继续，实际登录结果要用断言验证。需要验证码、二次验证、跨站单点登录或多步表单时请勿使用此选项。
3. 保存后只显示配置状态，再次打开可替换或移除。账号和密码保存在本机钥匙串，按工作区、用例与网站来源（协议、主机、端口）绑定。切换来源须重新输入或移除。移动项目组保留配置，复制用例、导出 YAML 和独立 --yaml 文件均不携带登录信息。删除用例时清理对应条目。CLI 使用 --case 执行已保存的用例时自动读取同一配置。
4. 开发版、构建版和命令行程序的签名可能不同。切换程序时，macOS 可能再次请求钥匙串授权。请核对请求来源。等待约 30 秒仍无法读取时，该条用例会停止，其他用例可继续运行。使用构建版时也可以直接运行同一程序的命令行入口 `build/darwin-arm64/test.app/Contents/MacOS/test e2e --case 用例ID`。

登录阶段不录像、不调用模型，提交失败会停止当前用例。密码不会作为命令行参数、环境变量或提示词传入。登录后网页呈现的账号名称和业务数据可能出现在截图、报告或模型请求中。请只在受信任的网站与脚本上使用专用测试账号，优先选择 HTTPS。ego lite 各空间仍可能共享同站点登录状态，多个不同账号同时测试时请选 Chromium。网页预览不接收账号密码。

## 三种用例写法

### AI 操作

每个非空行执行一次 Midscene act，最后执行一次预期断言。用具体控件名称和可见选项，尽量每行一个动作。

```text
在 Text input 中输入 Midscene Test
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
await page.locator('#my-text-id').fill('Midscene Test')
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
      - aiAct: 在 Text input 中输入 Midscene Test
      - aiAct: 在 Dropdown (select) 中选择 Two
      - aiAct: 点击 Submit 提交表单
      - aiAssert: 页面显示 Form submitted 和 Received!
```

## 模型和密钥

AI 操作、断言、协议检测和模型测试会请求选定的供应商，可能产生费用。运行 AI 用例会向该服务发送指令与页面截图。协议检测、模型列表和能力测试由用户主动触发。命令行默认沿用桌面选择。

**环境变量模式**可在项目根目录新建 .env.local，已有文件直接编辑，避免覆盖原有密钥。模板见 [.env.example](.env.example)。系统环境变量优先，其次为 .env.local 和 .env。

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

## 命令行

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

不指定用例时执行库中仍然存在的内置示例，使用已保存的模式。--model 接受 env、唯一模型 ID 或「供应商ID:模型ID」。--mode、--model、--workers 仅覆盖当次运行。--yaml 文件不会写入用例库。ego lite 只支持可视化，未指定 --workers 时默认最多创建 4 个独立空间并行执行。--workers 可指定任意正整数，实际并行数不超过用例数。Chromium 默认顺序执行。可用 --workers 1 强制顺序运行，命令行不改动工作台的并发设置。批次结束输出统计和报告路径。

## 运行记录和回放

「执行结果」和「运行历史」可以打开应用内报告、截图、生成脚本、Midscene 原版回放和连续录屏。回放保留原版时间轴、步骤详情与播放控制，并将常用界面文字译为中文。网页原文、模型输出和部分技术字段保持原样。连续录屏支持拖动进度、跳转步骤、切换用例与倍速。旧记录只会显示当时实际生成的内容。

默认数据目录为 ~/Library/Application Support/Midscene Workbench，可用 MIDSCENE_WORKBENCH_HOME 指定独立目录。workspace.json 保存项目组、用例与非敏感配置，runs 下按批次保存 result.json、index.html、截图、录屏及可用的 midscene.html。回放在隔离页面中打开，原文件不改写。截图、脚本、模型回复和视频可能包含页面业务数据，分享或归档前请检查内容。Playwright 录屏在本机转为 MP4，缺少 FFmpeg 时保留 WebM。ego lite 的连续录屏需要 FFmpeg，录制从打开目标页面后开始。

## 开发与检查

```sh
pnpm dev:web
pnpm generate
pnpm typecheck
pnpm lint
node --test e2e/*.test.ts
pnpm build:web
go test ./...
WORKBENCH_EGO_INTEGRATION=1 go test -count=1 -run TestEgoParallelIntegration -v .
WORKBENCH_INTEGRATION=1 WORKBENCH_EGO_INTEGRATION=1 go test -count=1 -race ./...
pnpm build
```

pnpm dev:web 仅提供浏览器预览和本地编辑。Go 绑定变化后运行 pnpm generate。集成测试使用本地页面和模拟模型，需安装 Chromium，启用 WORKBENCH_EGO_INTEGRATION 后还会打开 ego lite 测试空间。pnpm build 生成 build/ 下的 Mac 应用，当前版本从项目目录查找 e2e 和 node_modules，仍依赖本机 Node 及浏览器。分发前还需单独处理运行环境与签名。
