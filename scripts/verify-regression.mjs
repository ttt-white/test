// Run only via TestRegressionWorkbenchUI. The pipe is private to the test.
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'

const origin = process.argv[2]
assert.equal(new URL(origin).hostname, '127.0.0.1')
const temp = mkdtempSync(join(tmpdir(), 'wb-regression-ui-'))
const server = await createServer({
  logLevel: 'error',
  cacheDir: join(temp, 'cache'),
  optimizeDeps: { exclude: ['mygo-runtime'] },
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  plugins: [
    {
      name: 'regression-ui-test',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'mygo-runtime') return '\0fixture'
      },
      load(id) {
        if (id === '\0fixture')
          return 'export const isMyGo=()=>true;export const currentWindow={setTitle:async()=>{}};export const bind=name=>(...args)=>window.testCall(name.split(".")[1],args)'
      },
    },
  ],
})
const reader = createInterface({ input: process.stdin })
let counter = 0
const calls = new Map()
reader.on('line', (line) => {
  const { id, error, value } = JSON.parse(line)
  const call = calls.get(id)
  calls.delete(id)
  if (error) call.reject(Error(error))
  else call.resolve(value)
})
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1180, height: 780 } })
async function capture(name) {
  const dir = process.env.WORKBENCH_REGRESSION_SHOTS
  if (!dir) return
  await page.evaluate(() => document.fonts.ready.then(() => true))
  await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
}
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
try {
  await server.listen()
  await page.exposeFunction(
    'testCall',
    (name, args) =>
      new Promise((resolve, reject) => {
        const id = ++counter
        calls.set(id, { resolve, reject })
        process.stdout.write(JSON.stringify({ id, name, args }) + '\n')
      }),
  )
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  )
  await page.goto(server.resolvedUrls.local[0])
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const panel = page.locator('.detail-column')
  const run = async (status) => {
    await btn('测试套件').click()
    await btn('运行套件').click()
    await expect(dialog).toContainText(origin + '/permissions?id=3&id=4#confirm')
    await expect(dialog).toContainText('并行 2 条')
    if (status === '通过') await capture('01-suite')
    await btn('开始运行').click()
    await expect(panel.locator('.panel-heading .state-badge')).toHaveText(status, { timeout: 30000 })
  }
  await btn('测试套件').click()
  await btn('定时运行').click()
  await expect(dialog).toContainText(origin + '/permissions?id=3&id=4#confirm')
  await expect(btn('确认启用')).toBeDisabled()
  await dialog.getByRole('checkbox').click()
  await expect(btn('确认启用')).toBeEnabled()
  await dialog.getByLabel('执行时间').fill('10:30')
  await expect(btn('确认启用')).toBeDisabled()
  await btn('取消').click()
  await expect(dialog).toHaveCount(0)
  await run('通过')
  await run('失败')
  await panel.getByRole('button', { name: '失败诊断', exact: true }).click()
  const top = page.locator('.finding-row').first()
  await expect(top).toContainText('新增失败')
  await expect(top).toContainText('权限验证')
  await expect(top).toContainText('第 3 步')
  await expect(top).toContainText('断言')
  await capture('02-diagnosis')
  await top.getByText('截图对照').click()
  await expect(dialog.locator('img')).toHaveCount(2)
  await btn('标记差异').click()
  await expect(dialog).toContainText(/差异像素 [1-9]/)
  await capture('03-compare')
  await page.keyboard.press('Escape')
  await top.getByText('定位步骤').click()
  await expect(page.locator('.search-target[open] .search-step.failed-step')).toContainText('验证')
  await expect(page.locator('.search-target[open] .failure-text')).toHaveCount(1)
  await expect(page.locator('.search-target[open] .failed-step .failure-text')).toContainText('403')
  await capture('04-step')
  await panel.getByRole('button', { name: '失败诊断', exact: true }).click()
  await top.getByText('最近通过', { exact: false }).click()
  await expect(page.locator('.search-target[open] summary')).toContainText('权限验证')
  await page.locator('.history-entry').first().click()
  await panel.getByRole('button', { name: '失败诊断', exact: true }).click()
  await top.getByText('重跑', { exact: true }).click()
  await expect(dialog).toContainText('本机测试')
  await page.keyboard.press('Escape')
  await btn('端到端测试').click()
  const inspector = page.locator('.inspector')
  await page.locator('.project-tree .case-link').filter({ hasText: '权限验证' }).click()
  await expect(inspector).toContainText('第 3 步 · 断言失败')
  await expect(inspector.locator('.assertion-error dd')).toHaveText(['"Ready"', '"403"'])
  await expect(page.locator('.cm-content')).toContainText('toHaveTitle')
  await expect(page.locator('.timeline-row[aria-current]')).toContainText('验证')
  await capture('04-workspace')
  await inspector.getByRole('button', { name: '截图对照' }).click()
  await expect(dialog.locator('img')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await btn('单条重跑').click()
  await expect(dialog).toContainText('本机测试')
  await expect(dialog.locator('.target-list > div')).toHaveCount(1)
  await btn('确认重跑').click()
  await expect(inspector.locator('.inspector-case .state-badge')).toHaveText('通过', { timeout: 30000 })
  await expect(inspector).toContainText('恢复通过')
  await expect(page.locator('.workspace-status')).toContainText('已完成 1/1')
  await capture('05-workspace-recovery')
  await inspector.getByRole('button', { name: '失败诊断', exact: true }).click()
  await expect(top).toContainText('恢复通过')
  await capture('05-recovery')
  assert.deepEqual(errors, [])
  console.error('PASS suite, environment, new failure, actual screenshot diff, step, previous pass, single retry, recovery')
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-1300))
  throw e
} finally {
  reader.close()
  process.stdin.unref()
  await browser.close()
  await server.close()
  rmSync(temp, { recursive: true, force: true })
}
