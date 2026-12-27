# 接口与端到端测试扩展路线图

以下进度对应 Test v0.3.0。[使用说明](../README.md)和[离线手册](../public/user-guide.html)列出了入口和操作步骤。各版本的变更见[更新日志](../CHANGELOG.md)。

## 当前实现与验收

| 方向 | 已实现 | 验收入口 |
| --- | --- | --- |
| 接口串联 | 从成功响应提取指定业务字段，在同站点后续调用中作为整个参数或 JSON 值传递。变量按动线与数据行隔离。重新采集后可逐条审核唯一匹配的旧配置。 | [并行订单、缺字段、跳过后续请求](../backend/api_variables_test.go) · [动线复用](../backend/api_reuse_test.go) |
| 独立接口 | CSV / JSON 按行绑定、调试、重跑。支持 URL 编码表单、multipart、重复字段及手选本机文件。 | [表单、授权和文档更新](../backend/api_forms_test.go) · [绑定和重跑](../backend/api_variables_test.go) |
| 响应检查 | 状态、耗时、JSON 存在、相等、类型、包含、长度、数值范围、正则和响应头断言。可从调试结果选择类型断言。按状态和媒体类型校验本地 OpenAPI JSON 响应定义。 | [必填字段、类型、枚举和版本](../backend/api_contract_test.go) · [结构建议和同步提示](../e2e/api-suggestions.test.ts) |
| 录制与联动 | 支持稳定标识、角色、同源一级 iframe、快捷断言和下拉选择验证。网页联合验证支持查询条件、重复键及长数字。 | [录制回放](../e2e/manual-recorder.test.mjs) · [联合验证](../e2e/response-check.test.ts) |
| 网页回归 | Chromium、Firefox 和 WebKit 可组合视口及明暗。逐行记录实际运行环境，按原组合精确重跑。 | [多引擎与单组合失败](../backend/matrix_test.go) |
| 视觉、模拟及可访问性 | 支持人工审批基线、遮罩、像素数量或比例、同站点 Fetch / XHR 模拟、超时、错误统计和末页基础可访问性检查。 | [基线审批、并发冲突和模拟服务](../backend/visual_test.go) |
| 测试资产 | 共享数据集和公共步骤提供引用预览。支持批量修改负责人、标签、优先级，Git JSON 导出和重复项提示。 | [数据集事务](../backend/datasets_test.go) · [批量属性](../backend/metadata_test.go) · [导入回环](../e2e/shared-assets.test.ts) |
| 质量分析 | 按环境和版本查看首次失败率、重跑通过率、连续失败和耗时分位数。接口覆盖可按清单所属项目、文档和环境筛选，恢复备份时重建清单与项目的关联。按已记录用量统计每次通过的 Token，按自然月提醒。 | [统计口径和路由关联](../backend/quality_test.go) · [质量概览与桌面端交互](../backend/api_ui_test.go) |
| 工程交付 | 本机 CLI 按套件和环境执行，输出 JUnit、脱敏 JSON 和退出码。批次进度增量写入，可恢复旧快照。CI 执行绑定、构建、竞态与界面检查。 | [CLI](../backend/cli_suite_test.go) · [恢复和基准](../backend/checkpoints_test.go) · [CI](../.github/workflows/quality.yml) |

## 三个可复验的场景

1. **下单与查询**　第一步从 `data.id` 提取 `orderId`，第二步把 `{{flow.orderId}}` 填入查询的路径参数。两条动线并行时应各自查询本次订单。将第一步的提取路径改为不存在的字段，确认报错定位到来源步骤，后续查询没有发出。使用可重复写入的本地测试服务。
2. **跨浏览器回归**　用本地表单脚本、两行数据和六组配置生成十二条结果。令其中一行仅在手机深色配置失败，重跑时应只启动该组合。启用视觉回归时，先在报告中批准首次截图，再验证动态遮罩、颜色变化和不同视口的基线隔离。
3. **覆盖与追踪**　导入一份有多个操作的接口文档，只勾选部分操作。运行同一路径的两条接口用例，其中一条失败。进入「质量概览 → 接口覆盖」，检查未建用例的路径仍在列表，另一条通过不会掩盖失败。修复后单独重跑并查看变化。

在项目根目录运行以下命令可用临时工作区和本机服务复验核心流程。无需配置外部模型密钥。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox webkit
pnpm generate
pnpm lint
pnpm build:web
node --test e2e/*.test.ts e2e/*.test.mjs scripts/release.test.mjs
WORKBENCH_INTEGRATION=1 WORKBENCH_MATRIX=1 go test -race -count=1 -timeout=20m ./...
pnpm check:workspace
node scripts/check-workbench.mjs
node scripts/check-cli.mjs
MIDSCENE_API_UI=1 WORKBENCH_REGRESSION_UI=1 go test -count=1 -timeout=10m -run 'Test(API.*WorkbenchUI|RegressionWorkbenchUI)' ./backend
```

## 边界与下一步

- **浏览器与设备**　Firefox、WebKit 限未绑定账号的 Playwright 脚本。手机和平板只模拟视口。后续可以补充跨引擎录屏、AI / YAML 兼容性和真实设备验证。
- **接口与数据**　响应契约使用可解析的本地 JSON 定义。暂不加载外部引用，不支持复杂嵌套表单或跨站点变量。动线中的上游写入不会因重跑而被隐式重复。下一步可增加跨文档操作映射和契约变更历史。
- **结果解释**　文档与采集路径通过站点、方法和脱敏路径模板关联，未采集到调用不代表未执行过该业务。基础可访问性检查无法覆盖屏幕阅读器、复杂背景和完整的键盘交互。建议补充真实用户路径和专项检查。
- **团队协作**　用例文件导入会生成副本。执行、历史、文件授权和基线保存在本机。跨机器共享基线、分布式执行、外部平台协作及真实设备调度仍待评估。

## 开源参考

- Hurl 的[响应提取](https://hurl.dev/docs/capturing-response.html)与[请求格式](https://hurl.dev/docs/request.html)提供了具名变量、表单和文件参数的设计参考。
- Bruno 的[数据驱动测试](https://docs.usebruno.com/testing/automate-test/data-driven-testing)和[命令行运行](https://docs.usebruno.com/bru-cli/quick-start)展示了按数据行执行、环境选择和多格式报告。
- kin-openapi 的 [ValidateResponse](https://pkg.go.dev/github.com/getkin/kin-openapi/openapi3filter#ValidateResponse) 可用于验证响应是否符合已载入的 OpenAPI 规范。
- Playwright 的[项目配置](https://playwright.dev/docs/test-projects)、[设备与明暗模拟](https://playwright.dev/docs/emulation)、[视觉比较](https://playwright.dev/docs/test-snapshots)和[浏览器支持](https://playwright.dev/docs/browsers)分别对应配置矩阵、视觉基线和多引擎验收。
