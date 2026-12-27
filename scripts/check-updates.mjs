// Exercise the production UI without downloading an update or restarting this machine.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { preview } from 'vite'
import { readRelease } from './release-notes.mjs'
import { mockDesktop, seed } from './workbench-fixture.mjs'

function bridge() {
  window.update = { status: 'current', current: '1.1.0', progress: 0 }
  window.mygo = {
    window: { setTitle: () => {} },
    callWith: async (name, args) => {
      const method = name.split('.').at(-1)
      if (!['CheckAppUpdate', 'AppUpdateStatus', 'InstallAppUpdate', 'RestartAfterUpdate', 'OpenAppReleases'].includes(method))
        return window.fakeCall(method, ...args)
      window.calls.push([method, ...args])
      if (method === 'InstallAppUpdate') {
        window.update.status = 'installing'
        window.update.progress = 45
        await new Promise((resolve) => {
          window.finishUpdate = resolve
        })
        window.update.status = 'ready'
        window.update.progress = 100
      }
      return structuredClone(window.update)
    },
  }
}

const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  )
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '软件更新' })
  const count = (op) => page.evaluate((op) => window.calls.filter(([method]) => method === op).length, op)
  const automatic = dialog.getByRole('checkbox', { name: '启动时和每天自动检查更新' })
  const history = dialog.getByRole('region', { name: '历史更新日志' })
  const summary = dialog.locator('summary')
  const day = 24 * 60 * 60 * 1000
  await page.goto(url)
  await page.locator('#case-steps').waitFor()
  await expect(btn('检查更新')).toHaveCount(0)
  await page.addInitScript({
    content: '(' + mockDesktop.toString() + ')(' + JSON.stringify(seed) + ');(' + bridge.toString() + ')()',
  })
  await page.clock.install()
  await page.goto(url)
  await page.locator('#case-steps').waitFor()
  await page.evaluate(() => {
    window.update = { current: '1.1.0', status: 'available', version: '1.2.0', progress: 0, notes: '### 新增\n- 后台检查更新。' }
  })
  assert.equal(await count('CheckAppUpdate'), 0)
  await page.clock.fastForward(11000)
  await expect(btn('有新版本')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  assert.equal(await count('InstallAppUpdate'), 0)
  assert.equal(await count('CheckAppUpdate'), 1)
  await page.clock.fastForward(day)
  await expect.poll(() => count('CheckAppUpdate')).toBe(2)
  await btn('有新版本').click()
  await expect(dialog).toContainText('上次成功检查')
  await expect(dialog.getByRole('listitem')).toContainText('后台检查更新。')
  await expect(automatic).toBeChecked()
  await automatic.focus()
  await page.keyboard.press('Space')
  await expect(automatic).not.toBeChecked()
  await page.reload()
  await page.locator('#case-steps').waitFor()
  await page.clock.fastForward(day + 11000)
  assert.equal(await count('CheckAppUpdate'), 0)
  await btn('检查更新').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('已是最新版本')
  await expect(dialog).toContainText('1.1.0')
  await expect(automatic).not.toBeChecked()
  await automatic.click()
  await expect(automatic).toBeChecked()
  await page.reload()
  await page.locator('#case-steps').waitFor()
  await page.clock.fastForward(11000)
  await expect.poll(() => count('CheckAppUpdate')).toBe(1)
  await btn('检查更新').click()
  await expect(dialog).toContainText('已是最新版本')
  await btn('历史版本').click()
  assert.equal(await count('OpenAppReleases'), 1)
  await page.evaluate(() => {
    window.update = { ...window.update, status: 'error', message: '当前网络不可用' }
  })
  await btn('重新检查').click()
  await expect(dialog).toContainText('当前网络不可用')
  await expect(dialog).toContainText('上次成功检查')
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(history).toBeVisible()
  for (const release of [readRelease(), ...readRelease().history]) {
    await expect(history).toContainText('v' + release.version)
    await expect(history).toContainText(release.notes.split('- ')[1].split('\n')[0])
  }
  await page.keyboard.press('Tab')
  await expect(history).toBeFocused()
  await summary.click()
  await page.evaluate(() => {
    window.update = { ...window.update, status: 'disabled', message: '请使用正式版' }
  })
  await btn('重新检查').click()
  await expect(dialog).toContainText('请使用正式版')
  await expect(automatic).toHaveCount(0)
  await expect(btn('重新检查')).toHaveCount(0)
  await expect(summary).toBeVisible()
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.update = {
      current: '1.1.0',
      status: 'available',
      version: '1.2.0',
      progress: 0,
      notes: '### 新增\n\n- 可以查看中文更新日志。\n- <img src="x">\n\n### 改进\n\n- 支持按版本下载。',
    }
  })
  await btn('检查更新').click()
  await expect(dialog).toContainText('发现新版本 1.2.0')
  await expect(dialog.locator('img')).toHaveCount(0)
  await expect(dialog.getByRole('region', { name: '更新日志' })).toContainText('查看中文更新日志')
  await expect(btn('下载并安装')).toBeEnabled()
  await btn('重新检查').click()
  await expect(dialog).toContainText('发现新版本 1.2.0')
  assert.equal(await count('InstallAppUpdate'), 0)
  if (process.env.WB_UI_SHOTS) await page.screenshot({ path: join(process.env.WB_UI_SHOTS, 'update-light.png') })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(btn('有新版本')).toBeFocused()
  await page.locator('#case-steps').fill('未保存的更改')
  await btn('有新版本').click()
  await expect(btn('下载并安装')).toBeDisabled()
  await btn('稍后').click()
  await page.locator('#case-steps').fill(seed.cases[0].steps)
  await btn('切换到深色').click()
  await page.setViewportSize({ width: 360, height: 480 })
  await btn('有新版本').click()
  await expect(btn('下载并安装')).toBeEnabled()
  const overflow = await dialog.evaluate((el) =>
    [el, ...el.querySelectorAll('.update-actions,.update-notes')].some((n) => n.scrollWidth > n.clientWidth + 1),
  )
  assert(!overflow, 'dialog overflow')
  await expect(summary).toBeInViewport({ ratio: 1 })
  if (process.env.WB_UI_SHOTS) await page.screenshot({ path: join(process.env.WB_UI_SHOTS, 'update-dark.png') })
  await summary.click()
  await expect(history).toBeVisible()
  await history.focus()
  await expect(btn('下载并安装')).toBeInViewport({ ratio: 1 })
  await summary.click()
  await btn('下载并安装').click()
  await expect(dialog).toContainText('45%')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.evaluate(() => window.finishUpdate())
  await expect(btn('重启更新')).toBeVisible()
  const checks = await count('CheckAppUpdate')
  await page.clock.fastForward(day)
  assert.equal(await count('CheckAppUpdate'), checks)
  await btn('重启更新').click()
  await expect(dialog).toContainText('1.2.0 已安装')
  assert.equal(await count('RestartAfterUpdate'), 0)
  await btn('立即重启').click()
  assert.equal(await count('RestartAfterUpdate'), 1)
  assert.deepEqual(await page.evaluate(() => window.calls.filter(([m]) => m === 'InstallAppUpdate')), [
    ['InstallAppUpdate', '1.2.0'],
  ])
  assert.deepEqual(errors, [])
  console.log(
    'PASS 浏览器预览、启动和每日检查、持久开关、键盘焦点、离线日志、手动重试、未保存保护、深浅主题、窄屏、下载进度与确认重启',
  )
} finally {
  await browser.close()
  await server.close()
}
