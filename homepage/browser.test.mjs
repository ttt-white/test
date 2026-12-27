import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { preview } from 'vite'

const base = new URL(JSON.parse(readFileSync('package.json', 'utf8')).homepage).pathname
let browser
let server
let site
before(async () => {
  server = await preview({ root: 'homepage', base, appType: 'mpa', configFile: false, preview: { host: '127.0.0.1', port: 0 } })
  site = 'http://127.0.0.1:' + server.httpServer.address().port + base
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  await server?.close()
})

async function open(t, path, options) {
  const page = await browser.newPage(options)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.url())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(5000)
  const response = await page.goto(site + path)
  assert.equal(response.status(), 200)
  return page
}

test('首页可以用键盘跳到正文、切换主题、访问手册', async (t) => {
  const page = await open(t, '', { colorScheme: 'dark' })
  await page.keyboard.press('Tab')
  assert.equal(await page.locator(':focus').textContent(), '跳到正文')
  await page.keyboard.press('Enter')
  await page.waitForURL(site + '#main')
  await page.getByRole('button', { name: '切换为浅色主题' }).click()
  await page.getByRole('link', { name: '快速上手' }).click()
  await page.waitForURL(site + 'guide/#setup')
  await page.getByRole('button', { name: '切换为深色主题' }).waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  assert(await page.locator('#setup h2').isVisible())
})

test('分类和搜索可以组合、刷新保留、清空恢复', async (t) => {
  const page = await open(t, 'blog/')
  const cards = page.locator('article:visible')
  const total = await cards.count()
  await page.getByRole('button', { name: '接口测试' }).click()
  const search = page.getByRole('searchbox')
  await search.fill('200')
  await page.reload()
  assert.equal(await search.inputValue(), '200')
  assert.equal(await page.getByRole('button', { name: '接口测试' }).getAttribute('aria-pressed'), 'true')
  await page.locator('a[href$="/blog/check-api/"]').waitFor()
  await search.fill('NoMatchingArticle')
  assert.equal(await cards.count(), 0)
  await page.getByRole('button', { name: '清除筛选' }).click()
  assert.equal(await cards.count(), total)
  assert.equal(page.url(), site + 'blog/')
})

test('表单练习与示例断言一致，填写内容不发往服务器', async (t) => {
  const page = await open(t, 'blog/browser-form/#practice')
  const sent = []
  page.on('request', (request) => sent.push(request.url()))
  for (const [name, env] of [
    ['Test', '预发布'],
    ['Atlas', '开发'],
    ['Orion', '预发布'],
  ]) {
    await page.getByLabel('项目名称').fill(name)
    await page.getByLabel('运行环境').selectOption({ label: env })
    await page.getByRole('button', { name: '生成预览' }).click()
    assert.equal(await page.getByRole('status').textContent(), name + ' · ' + env)
  }
  assert.deepEqual(sent, [])
})

test('窄屏和桌面可直接访问各页，关闭脚本仍可读正文', async (t) => {
  const page = await open(t, 'blog/', { javaScriptEnabled: false })
  const articles = await page.locator('article a').evaluateAll((links) => links.map((link) => link.href))
  for (const url of [site, site + 'playground/', site + 'blog/', site + 'guide/', site + 'changelog/', ...articles]) {
    await page.goto(url)
    assert(await page.locator('main h1').isVisible(), url)
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), url + ' @ ' + width)
    }
  }
})

test('工作区截图跟随主题，窄屏可展开桌面原图并用 Esc 关闭', async (t) => {
  const page = await open(t, '', { colorScheme: 'dark', viewport: { width: 390, height: 844 } })
  const shot = page.locator('.workspace img')
  await shot.evaluate((image) => image.decode())
  assert.equal(await shot.evaluate((image) => image.currentSrc), site + 'workspace-compact-dark.webp')
  await page.getByRole('button', { name: '切换为浅色主题' }).click()
  await shot.evaluate((image) => image.decode())
  assert.equal(await shot.evaluate((image) => image.currentSrc), site + 'workspace-compact-light.webp')
  await page.getByRole('link', { name: '放大查看端到端测试截图' }).click()
  const viewer = page.getByRole('dialog', { name: '端到端测试' })
  assert.equal(await viewer.locator('img').evaluate((image) => image.src), site + 'workspace-light.webp')
  await page.keyboard.press('Escape')
  assert.equal(await viewer.isVisible(), false)
})

test('在线练习可运行表单和订单示例，断言失败后能重新运行', async (t) => {
  const page = await open(t, '', { reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })
  await page.getByRole('link', { name: '在线练习' }).click()
  await page.waitForURL(site + 'playground/')
  const run = page.locator('#run')
  await run.click()
  await page.locator('#form[data-state="passed"]').waitFor({ state: 'attached' })
  assert.equal(await page.locator('#demo-form output').textContent(), 'Test · 预发布')
  await page.getByRole('button', { name: 'order.spec.ts' }).click()
  await page.route('**/order.json', (route) => route.fulfill({ json: { code: 0, data: { id: 1001, status: 'pending' } } }), {
    times: 1,
  })
  await run.click()
  await page.locator('#api[data-state="failed"]').waitFor({ state: 'attached' })
  assert.match(await page.locator('#api .reason').textContent(), /paid.*pending/)
  assert.match(await page.locator('#api .code-line[data-state="failed"]').textContent(), /data.status/)
  await run.click()
  await page.locator('#api[data-state="passed"]').waitFor({ state: 'attached' })
  assert.equal(await page.locator('#api li[data-state="passed"]').count(), 4)
  assert.equal(await page.locator('#api .reason').isVisible(), false)
  assert.equal(await page.locator('#api samp').last().textContent(), 'paid')
  await page.getByRole('link', { name: '查看教程' }).click()
  await page.waitForURL(site + 'blog/check-api/')
})

test('快捷搜索支持方向键、关闭和直接打开手册章节', async (t) => {
  const page = await open(t, 'blog/')
  await page.getByRole('button', { name: '搜索全站' }).click()
  const search = page.getByRole('dialog')
  const input = search.getByRole('searchbox')
  await input.fill('表单 playWRIGHT')
  await page.keyboard.press('ArrowDown')
  assert.match(await page.locator(':focus').textContent(), /Playwright/)
  await page.keyboard.press('Escape')
  assert.equal(await search.isVisible(), false)
  await page.keyboard.press('Control+k')
  await input.fill('安装与自检')
  await page.keyboard.press('Enter')
  await page.waitForURL(site + 'guide/#setup')
  await page.keyboard.press('Meta+k')
  await input.fill('独立接口与断言')
  await page.keyboard.press('Enter')
  await page.waitForURL(site + 'guide/#api')
  assert.equal(await search.isVisible(), false)
})
