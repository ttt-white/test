// Run from TestAPIWorkbenchUI. stdin/stdout are reserved for the test host.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

const origin = process.argv[2]
assert.equal(new URL(origin).hostname, '127.0.0.1')
const temp = mkdtempSync(join(tmpdir(), 'wb-api-ui-'))
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  cacheDir: join(temp, 'cache'),
  optimizeDeps: { exclude: ['mygo-runtime'] },
  plugins: [
    {
      name: 'native-host-for-tests',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'mygo-runtime') return '\0desktop'
      },
      load(id) {
        if (id === '\0desktop')
          return 'export const isMyGo=()=>!!window.desktopCall;export const currentWindow={setTitle:async()=>{}};export const bind=name=>(...args)=>window.desktopCall(name.split(".")[1],args)'
      },
    },
  ],
})
const answers = createInterface({ input: process.stdin })
const pending = new Map()
let counter = 0
answers.on('line', (line) => {
  const { id, error, value } = JSON.parse(line)
  const reply = pending.get(id)
  pending.delete(id)
  if (error) reply.reject(new Error(error))
  else reply.resolve(value)
})
const errors = []
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.setDefaultTimeout(7500)
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
await page.exposeFunction(
  'desktopCall',
  (name, args) =>
    new Promise((resolve, reject) => {
      const id = ++counter
      pending.set(id, { resolve, reject })
      process.stdout.write(JSON.stringify({ id, name, args }) + '\n')
    }),
)
await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()))
const btn = (name) => page.getByRole('button', { name, exact: true })
const field = (name) => page.getByLabel(name, { exact: true })
const dialog = page.getByRole('dialog')
const check = (name) => page.getByRole('checkbox', { name, exact: true })
const nav = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true })
async function searchCase(name) {
  await btn('全局搜索').click()
  await dialog.getByRole('combobox', { name: '全局搜索' }).fill(name)
  await dialog.getByRole('button', { name: '用例', exact: true }).click()
  await dialog.getByRole('option').filter({ hasText: name }).first().click()
}
const select = async (label, name) => {
  await field(label).click()
  await page.getByRole('option', { name, exact: true }).click()
}
const panel = async (name) => {
  await btn(name).click()
}
async function code(label, raw) {
  await field(label).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(raw)
}
async function layout(name) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished),
    )
  })
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'body, .work-area, main, .preset-dialog, .editor-panel, .api-editor, .api-entry, .api-import-list,.api-response, .case-form, .step-heading, .target-list,.segmented,.api-request-line,.api-options,.api-import-fields,.api-stats,.api-operation,.api-fields',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  if (process.env.WB_UI_SHOTS) await page.screenshot({ path: join(process.env.WB_UI_SHOTS, name + '.png') })
  assert.deepEqual(overflow, [], name + ' overflow ' + JSON.stringify(overflow))
  if (page.viewportSize().width <= 625 && !(await dialog.count())) {
    const hidden = await page.locator('.rail button').evaluateAll((buttons) =>
      buttons
        .filter((button) => {
          const box = button.getBoundingClientRect()
          return !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        })
        .map((button) => button.getAttribute('aria-label')),
    )
    assert.deepEqual(hidden, [], name + ' inaccessible navigation controls')
  }
}
const examples = {
  swagger: '2.0',
  info: { title: '仓库', version: '1' },
  host: 'example.invalid',
  schemes: ['https'],
  paths: { '/stock': { get: { tags: ['库存'], summary: '库存查询', responses: { 200: { description: 'OK' } } } } },
}
try {
  await server.listen()
  await page.goto(server.resolvedUrls.local[0])
  await expect(nav('测试用例')).toHaveAttribute('aria-current', 'page')
  await expect(btn('导入接口')).toHaveCount(0)
  await expect(page.locator('.step-heading')).not.toContainText('接口测试')
  await check('选择新增待办').click()
  await field('用例名称').fill('网页草稿保留')
  await nav('接口测试').focus()
  await page.keyboard.press('Enter')
  await expect(nav('接口测试')).toHaveAttribute('aria-current', 'page')
  await expect(btn('新建接口')).toBeVisible()
  await expect(btn('运行接口')).toBeDisabled()
  await expect(page.locator('.case-row')).toHaveCount(0)
  await expect(page.locator('.project-row')).toHaveCount(0)
  await expect(field('浏览器模式')).toHaveCount(0)
  await expect(field('运行模型')).toHaveCount(0)
  await layout('api-empty-light')
  await btn('导入接口').click()
  await field('JSON 文档地址').fill(origin + '/v3/api-docs')
  await btn('解析并预览').click()
  await expect(dialog).toContainText('订单服务')
  await expect(check('POST /upload')).toBeDisabled()
  await expect(field('基础地址')).toHaveValue(origin + '/api/v1')
  await check('选择分组 订单').click()
  await expect(btn('导入选中的 0 个接口')).toBeDisabled()
  await check('选择分组 订单').click()
  await field('筛选接口').fill('GET /orders')
  await expect(dialog.locator('.api-operation')).toHaveCount(1)
  await field('筛选接口').clear()
  await layout('import-light')
  await page.keyboard.press('Tab')
  assert(await dialog.evaluate((el) => el.contains(document.activeElement)))
  await btn('导入选中的 2 个接口').click()
  await expect(field('用例名称')).toHaveValue('创建订单')
  await expect(btn('发送请求')).toBeDisabled()
  await expect(field('浏览器模式')).toHaveCount(0)
  await expect(field('运行模型')).toHaveCount(0)
  await btn('运行接口').click()
  await expect(dialog).toContainText('必填字段')
  await expect(btn('确认并运行')).toBeDisabled()
  await page.keyboard.press('Escape')
  await panel('请求体')
  await code('JSON 请求体', '{"count":2,"address":{"city":"杭州"}}')
  await btn('格式化 JSON').click()
  await panel('认证')
  await expect(field('认证方式')).toContainText('Bearer Token')
  await field('接口密钥').fill('local-value')
  await btn('保存密钥').click()
  await expect(page.locator('.api-fields')).toContainText('钥匙串中已保存')
  await btn('保存').click()
  await expect(page.locator('.unsaved')).toHaveCount(0)
  await btn('发送请求').click()
  await expect(dialog).toContainText('确认发送写入请求')
  await expect(dialog).toContainText(origin + '/api/v1/orders')
  await btn('确认发送').click()
  await expect(page.locator('.api-response')).toContainText('HTTP 201')
  await expect(page.locator('.api-response')).toContainText('debug-only-value')
  await panel('断言结果')
  await expect(page.locator('.api-response')).toContainText('201,202')
  await layout('debug-light')
  await page.locator('.case-link').filter({ hasText: '详情' }).click()
  await field('路径参数值 id').fill('42')
  await btn('保存').click()
  await expect(page.locator('.unsaved')).toHaveCount(0)
  await check('选择项目组订单').click()
  await expect(check('选择新增待办')).toHaveCount(0)
  await expect(page.locator('.case-row')).toHaveCount(2)
  await expect(field('操作步骤执行方式')).toHaveCount(0)
  await expect(page.locator('.selection-summary')).toContainText('已选 · 2')
  await field('并行数量').fill('2')
  await nav('测试用例').click()
  await expect(field('用例名称')).toHaveValue('网页草稿保留')
  await expect(check('选择新增待办')).toBeChecked()
  await expect(check('选择项目组订单')).toHaveCount(0)
  await expect(field('并行数量')).toHaveValue('1')
  await expect(field('浏览器模式')).toBeVisible()
  await searchCase('创建订单')
  await expect(nav('接口测试')).toHaveAttribute('aria-current', 'page')
  await expect(field('用例名称')).toHaveValue('创建订单')
  await expect(check('选择项目组订单')).toBeChecked()
  await expect(field('并行数量')).toHaveValue('2')
  await btn('保存为套件').click()
  await expect(field('套件浏览器')).toHaveCount(0)
  await expect(dialog.locator('.member-list').getByRole('button').filter({ hasText: '新增待办' })).toHaveCount(0)
  await expect(dialog).toContainText('网页和接口分开运行')
  await expect(dialog.getByText('网页用例', { exact: true })).toBeDisabled()
  await expect(btn('全部加入')).toBeDisabled()
  await field('套件名称').fill('订单接口回归')
  await btn('保存套件').click()
  await expect(dialog).toHaveCount(0)
  await btn('测试套件').click()
  await btn('新建测试套件').click()
  await expect(dialog.locator('.member-list').first()).toContainText('新增待办')
  await dialog.getByText('接口用例', { exact: true }).click()
  await expect(dialog.locator('.member-list').first()).not.toContainText('新增待办')
  await btn('全部加入').click()
  await expect(dialog.locator('.member-number')).toHaveCount(2)
  await expect(dialog.getByText('网页用例', { exact: true })).toBeDisabled()
  await btn('取消').click()
  await btn('运行套件').click()
  await expect(dialog).toContainText('写入请求')
  await expect(dialog).toContainText('/orders/42?q=second')
  await btn('确认并运行').click()
  await expect(btn('测试报告')).toBeVisible({ timeout: 12000 })
  await btn('测试报告').click()
  await expect(dialog).toContainText('HTTP 200')
  await expect(dialog).toContainText('HTTP 201')
  await expect(dialog).not.toContainText('debug-only-value')
  await expect(dialog).not.toContainText('q=second')
  await layout('report-light')
  await page.keyboard.press('Escape')
  console.error('PASS API menu, independent selections and drafts, search routing, URL import, debug, suite, report')
  await nav('测试用例').click()
  await expect(page.locator('.results-panel')).not.toContainText('订单接口回归')
  await nav('接口测试').click()
  await expect(page.locator('.results-panel')).toContainText('订单接口回归')
  await btn('切换到深色').click()
  await page.setViewportSize({ width: 375, height: 740 })
  await layout('api-menu-dark-narrow')
  await btn('导入接口').click()
  await panel('本地文件')
  await field('选择 JSON 文件').setInputFiles({
    name: 'stock.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(examples)),
  })
  await btn('解析并预览').click()
  await expect(dialog).toContainText('Swagger 2.0')
  await field('基础地址').fill(origin)
  await layout('file-dark-narrow')
  await btn('导入选中的 1 个接口').click()
  await expect(field('请求地址')).toHaveValue(origin + '/stock')
  await btn('导入接口').click()
  await panel('粘贴 JSON')
  await code('接口文档 JSON', JSON.stringify(examples))
  await btn('解析并预览').click()
  await field('基础地址').fill(origin)
  await btn('导入选中的 1 个接口').click()
  await expect(page.locator('.toast-notice')).toContainText('跳过 1 个')
  await expect(page.locator('.case-link').filter({ hasText: '库存查询' })).toHaveCount(1)
  await btn('新建').click()
  await expect(field('请求方法')).toContainText('GET')
  await field('用例名称').fill('手工更新')
  await select('请求方法', 'PATCH')
  await field('请求地址').fill('https://dev.example.invalid/manual/{id}')
  await field('路径参数值 id').fill('a/b')
  await btn('添加查询参数').click()
  await field('查询参数名称 2').fill('page')
  await field('查询参数值 page').fill('1')
  await layout('params-dark-narrow')
  await panel('请求头')
  await btn('添加请求头').click()
  await field('请求头名称 3').fill('X-Request')
  await field('请求头值 X-Request').fill('example')
  await panel('请求体')
  await code('JSON 请求体', '{')
  await expect(btn('发送请求')).toBeDisabled()
  await code('JSON 请求体', '{"id":1234567890123456789}')
  await btn('格式化 JSON').click()
  await expect(field('JSON 请求体')).toContainText('1234567890123456789')
  await layout('body-dark-narrow')
  await panel('断言')
  await btn('添加断言').click()
  await field('字段路径 2').fill('data.list[0].id')
  await field('预期值 2').fill('0')
  await layout('checks-dark-narrow')
  await panel('认证')
  await select('认证方式', 'API Key')
  await field('接口密钥').fill('unsaved')
  await select('接口调试环境', '本地联调')
  await expect(field('接口密钥')).toHaveValue('')
  await field('接口密钥').fill('manual-value')
  await btn('保存密钥').click()
  await expect(page.locator('.api-fields')).toContainText('钥匙串中已保存')
  await btn('发送请求').click()
  await expect(dialog).toContainText(origin + '/manual/a%2Fb?page=1')
  await btn('确认发送').click()
  await expect(page.locator('.api-response')).toContainText('接口断言')
  await expect(page.locator('.api-response')).toContainText('HTTP 200')
  await panel('响应头')
  await expect(page.locator('.api-response')).toContainText('X-Debug: manual')
  await layout('response-dark-narrow')
  await btn('保存').click()
  await expect(page.locator('.unsaved')).toHaveCount(0)
  await btn('新建').click()
  await field('用例名称').fill('保留未保存的编辑')
  await field('请求地址').fill(origin + '/slow')
  await nav('测试用例').click()
  await expect(field('用例名称')).toHaveValue('网页草稿保留')
  await searchCase('创建订单')
  await expect(page.getByText('放弃未保存的用例更改？')).toBeVisible()
  await page.keyboard.press('Escape')
  await nav('接口测试').click()
  await expect(field('请求地址')).toHaveValue(origin + '/slow')
  await btn('导入接口').click()
  await panel('粘贴 JSON')
  await code('接口文档 JSON', '{"invalid":true}')
  await btn('解析并预览').click()
  await expect(dialog).toContainText('仅支持 Swagger')
  await expect(field('接口文档 JSON')).toContainText('invalid')
  const paths = Object.fromEntries(
    Array.from({ length: 65 }, (_, i) => [
      '/inventory/' + String(i + 1).padStart(2, '0'),
      { get: { tags: ['物料'], responses: { 200: { description: 'ok' } } } },
    ]),
  )
  const bulk = { openapi: '3.2.0', info: examples.info, servers: [{ url: 'https://inventory.invalid' }], paths }
  await code('接口文档 JSON', JSON.stringify(bulk))
  await btn('解析并预览').click()
  await expect(dialog).toContainText('共 65 个接口')
  await btn('上一步').click()
  await expect(field('接口文档 JSON')).toContainText('3.2.0')
  await btn('解析并预览').click()
  await expect(dialog.locator('.api-operation')).toHaveCount(60)
  await check('选择分组 物料').click()
  await expect(btn('导入选中的 0 个接口')).toBeDisabled()
  await check('GET /inventory/01').click()
  await btn('接口下一页').click()
  await expect(dialog.locator('.api-operation')).toHaveCount(5)
  await check('GET /inventory/65').click()
  await btn('接口上一页').click()
  await expect(check('GET /inventory/01')).toBeChecked()
  await field('筛选接口').fill('GET 物料 /inventory/65')
  await expect(check('GET /inventory/65')).toBeChecked()
  await expect(dialog.locator('.api-operation')).toHaveCount(1)
  await field('基础地址').fill('/relative')
  await expect(btn('导入选中的 2 个接口')).toBeDisabled()
  await btn('恢复文档地址').click()
  await expect(field('基础地址')).toHaveValue('https://inventory.invalid')
  await field('基础地址').fill(origin + '/api')
  await select('导入到项目组', '顶层')
  await btn('导入选中的 2 个接口').click()
  await expect(page.locator('.toast-notice')).toContainText('已保留当前编辑')
  await expect(field('用例名称')).toHaveValue('保留未保存的编辑')
  await expect(field('请求地址')).toHaveValue(origin + '/slow')
  await field('搜索用例').fill('GET inventory')
  await expect(page.locator('.case-link')).toHaveCount(2)
  await expect(page.locator('.case-link').first()).toHaveAttribute('title', /api\/inventory/)
  await field('搜索用例').clear()
  console.error('PASS parse error recovery, pagination, filtering, base override, project selection and unsaved drafts')
  await select('接口调试环境', '用例原址')
  await btn('发送请求').click()
  await btn('确认发送').click()
  await btn('取消请求').click()
  await expect(page.locator('.api-response')).toContainText('请求已停止')
  assert(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('manual-value'))
  // A submitted batch belongs to its editor even when we visit the other
  // menu or reload the workbench while the native HTTP request is active.
  await btn('运行接口').click()
  await expect(dialog).toContainText(origin + '/slow')
  await btn('开始运行').click()
  await expect(nav('接口测试')).toHaveAttribute('aria-current', 'page')
  await expect(btn('停止运行')).toBeVisible()
  await nav('测试用例').click()
  await expect(btn('停止运行')).toHaveCount(0)
  await expect(page.locator('.results-panel')).not.toContainText('保留未保存的编辑')
  await page.reload()
  await expect(nav('接口测试')).toHaveAttribute('aria-current', 'page')
  await expect(check('选择保留未保存的编辑')).toBeChecked()
  await btn('停止运行').click()
  await expect(page.locator('.results-panel')).toContainText('已停止')
  await expect(btn('停止运行')).toHaveCount(0)
  console.error('PASS scope of stop control, active API batch restoration and cancellation')
  const web = await browser.newPage({ viewport: { width: 1030, height: 750 } })
  web.setDefaultTimeout(7500)
  web.on('pageerror', (e) => errors.push(e.message))
  await web.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(server.resolvedUrls.local[0]).origin ? route.continue() : route.abort(),
  )
  const webButton = (name) => web.getByRole('button', { name, exact: true })
  const webField = (name) => web.getByLabel(name, { exact: true })
  await web.goto(server.resolvedUrls.local[0])
  await web.locator('.case-row').first().waitFor()
  const initialWebCases = await web.locator('.case-row').evaluateAll((rows) => rows.map((row) => row.dataset.case))
  await webButton('接口测试').click()
  await webButton('新建接口').click()
  await webField('用例名称').fill('网页接口预览')
  await webField('请求地址').fill('https://preview.invalid/users/{id}')
  await webField('路径参数值 id').fill('42/a')
  await webButton('认证').click()
  await webField('认证方式').click()
  await web.getByRole('option', { name: 'Bearer Token' }).click()
  await expect(webField('接口密钥')).toBeDisabled()
  await expect(webButton('发送请求')).toBeDisabled()
  await webButton('保存').click()
  await expect(web.locator('.unsaved')).toHaveCount(0)
  // Simulate an older workspace where this ID used to be a web test.
  await web.evaluate(() => {
    const key = 'midscene.preview.v1'
    const lib = JSON.parse(localStorage.getItem(key))
    const current = lib.cases.find((c) => c.mode === 'api')
    const old = lib.cases.find((c) => c.mode === 'ai')
    lib.versions = [{ case: { ...old, id: current.id, name: '旧版网页' }, version: 'v1', at: Date.now() }]
    localStorage.setItem(key, JSON.stringify(lib))
  })
  await web.reload()
  await expect(webField('用例名称')).toHaveValue('网页接口预览')
  await webButton('版本记录').click()
  await webButton('在「测试用例」新建副本').click()
  await expect(webField('用例名称')).toHaveValue('旧版网页')
  await expect(webField('操作步骤执行方式')).toBeVisible()
  await expect(web.locator('.unsaved')).toBeVisible()
  await webButton('接口测试').click()
  await expect(webField('用例名称')).toHaveValue('网页接口预览')
  await webButton('版本记录').click()
  await expect(webButton('在「测试用例」新建副本')).toBeDisabled()
  await web.keyboard.press('Escape')
  await webButton('运行接口').click()
  await expect(web.getByRole('dialog')).toContainText('https://preview.invalid/users/42%2Fa')
  await expect(webButton('开始运行')).toBeDisabled()
  await web.keyboard.press('Escape')
  await webButton('导入接口').click()
  await webField('JSON 文档地址').fill('https://preview.invalid/swagger.json')
  await expect(webButton('解析并预览')).toBeDisabled()
  await web.keyboard.press('Escape')
  await webButton('删除用例').click()
  await webButton('确认移除').click()
  await expect(webButton('新建接口')).toBeVisible()
  await expect(webButton('运行接口')).toBeDisabled()
  await expect(web.locator('.case-row')).toHaveCount(0)
  await webButton('测试用例').click()
  await expect(web.locator('.case-row')).toHaveCount(initialWebCases.length)
  assert.deepEqual(await web.locator('.case-row').evaluateAll((rows) => rows.map((row) => row.dataset.case)), initialWebCases)
  await web.close()
  console.error('PASS browser-only preview, local persistence and desktop-only controls')
  assert.deepEqual(errors, [])
  console.error(
    'PASS file, pasted JSON, deduplication, manual request, cancellation, precise JSON, key isolation, dark narrow layout',
  )
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1150))
  throw e
} finally {
  answers.close()
  process.stdin.pause()
  await browser.close()
  await server.close()
  rmSync(temp, { recursive: true, force: true })
}
