import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Read the computed CSS values, including color-mix(), without duplicating the palette definitions.
function paletteMetrics() {
  const root = getComputedStyle(document.documentElement)
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const luminance = (name) => {
    const value = root.getPropertyValue('--' + name)
    if (!CSS.supports('color', value)) throw Error('Invalid theme color ' + name)
    canvas.fillStyle = value
    canvas.fillRect(0, 0, 1, 1)
    const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, (channel) => {
      const x = channel / 255
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const failures = []
  function contrast(text, backgrounds, minimum = 4.5) {
    const a = luminance(text)
    for (const background of backgrounds) {
      const b = luminance(background)
      const ratio = Math.max(a / b, b / a)
      if (ratio < minimum) failures.push([text, background, ratio])
    }
  }
  for (const text of ['foreground', 'shade', 'subtle', 'muted-foreground', 'ink']) {
    contrast(text, ['card', 'background', 'soft', 'code', 'muted'])
  }
  for (const status of ['pass', 'warn', 'fail', 'sky', 'pink']) contrast(status, ['card', 'code', status + '-bg'])
  contrast('primary', ['card', 'primary-foreground', 'soft'])
  contrast('ring', ['card', 'background', 'soft'], 3)
  contrast('input', ['card', 'background', 'muted', 'code'], 3)
  const preview = getComputedStyle(document.querySelector('.palette-options [aria-pressed=true] .palette-preview'))
  for (const name of ['--primary', '--soft', '--background', '--card', '--foreground']) {
    if (root.getPropertyValue(name) !== preview.getPropertyValue(name)) failures.push(['preview', name])
  }
  return { primary: root.getPropertyValue('--primary'), failures }
}

export async function checkAppearance(page) {
  const root = page.locator('html')
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const selected = (name) => expect(btn(name)).toHaveAttribute('aria-pressed', 'true')
  const stored = () => page.evaluate(() => [localStorage.getItem('midscene.theme'), localStorage.getItem('midscene.palette')])
  const scheme = (colorScheme) => page.emulateMedia({ colorScheme })
  assert.deepEqual(await stored(), [null, null])
  await btn('运行设置').click()
  await selected('跟随系统')
  await selected('经典蓝')
  await scheme('dark')
  await expect(root).toHaveCSS('color-scheme', 'dark')
  await expect(page.locator('.appearance-mode')).toContainText('当前为深色')
  assert.deepEqual(await stored(), [null, null])
  await btn('切换到浅色').click()
  await selected('浅色')
  await scheme('light')
  await scheme('dark')
  await expect(root).toHaveCSS('color-scheme', 'light')
  assert.deepEqual(await stored(), ['light', null])
  await page.reload()
  await btn('运行设置').click()
  await selected('浅色')
  const palettes = { blue: '经典蓝', teal: '青绿', violet: '紫罗兰', sand: '暖砂', graphite: '石墨' }
  const colors = new Set()
  for (const [mode, label] of [
    ['light', '浅色'],
    ['dark', '深色'],
  ]) {
    await btn(label).click()
    await expect(root).toHaveCSS('color-scheme', mode)
    for (const [key, name] of Object.entries(palettes)) {
      await btn(name).click()
      await selected(name)
      await expect(root).toHaveAttribute('data-palette', key)
      const { primary, failures } = await page.evaluate(paletteMetrics)
      assert.deepEqual(failures, [], [mode, key, JSON.stringify(failures)].join(' '))
      colors.add(primary)
    }
  }
  assert.equal(colors.size, 10)
  await scheme('light')
  await page.reload()
  await btn('运行设置').click()
  await selected('深色')
  await selected('石墨')
  await expect(root).toHaveCSS('color-scheme', 'dark')
  await btn('恢复默认').click()
  await selected('跟随系统')
  await selected('经典蓝')
  assert.deepEqual(await stored(), ['system', 'blue'])
  await btn('经典蓝').press('ArrowRight')
  await expect(btn('青绿')).toBeFocused()
  await expect(btn('青绿')).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Space')
  await selected('青绿')
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(page.locator('.palette-options')).toHaveAttribute('data-orientation', 'vertical')
  await btn('青绿').press('ArrowDown')
  await expect(btn('紫罗兰')).toBeFocused()
  await page.keyboard.press('Space')
  await selected('紫罗兰')
  for (const item of await page.locator('.appearance, .palette-options button, .rail-bottom button').all()) {
    assert(await item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.offsetHeight >= 24 && el.offsetWidth >= 24))
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await btn('使用帮助').click()
  const guide = page.frameLocator('.guide-dialog iframe')
  const manual = guide.locator('html')
  await expect(manual).toHaveAttribute('data-palette', 'violet')
  await guide.getByRole('link', { name: '调试接口', exact: true }).click()
  await expect(guide.locator('#api h2')).toBeInViewport()
  await scheme('dark')
  await expect(manual).toHaveCSS('color-scheme', 'dark')
  const other = await page.context().newPage()
  // The saved appearance must already be applied when the main bundle has not run yet.
  await other.emulateMedia({ colorScheme: 'dark' })
  await other.route('**/assets/index-*.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await other.goto(page.url())
  await expect(other.locator('#root')).toBeEmpty()
  await expect(other.locator('html')).toHaveAttribute('data-palette', 'violet')
  await expect(other.locator('html')).toHaveCSS('color-scheme', 'dark')
  await other.evaluate(() => localStorage.setItem('midscene.palette', 'sand'))
  await expect(manual).toHaveAttribute('data-palette', 'sand')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const guide = document.querySelector('.guide-dialog iframe').contentDocument
        return (
          getComputedStyle(guide.body).backgroundColor === getComputedStyle(document.querySelector('.appearance')).backgroundColor
        )
      }),
    )
    .toBe(true)
  await expect(guide.locator('#api h2')).toBeInViewport()
  await page.emulateMedia({ media: 'print' })
  await expect(manual).toHaveCSS('color-scheme', 'light')
  await expect(guide.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.emulateMedia({ media: 'screen' })
  await guide.locator('#api a').first().press('Escape')
  await expect(page.locator('.guide-dialog')).toHaveCount(0)
  await other.evaluate(() => {
    localStorage.setItem('midscene.theme', 'invalid')
    localStorage.setItem('midscene.palette', 'missing')
  })
  await other.close()
  await page.reload()
  await btn('运行设置').click()
  await selected('跟随系统')
  await selected('经典蓝')
  await expect(root).toHaveCSS('color-scheme', 'dark')
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'midscene.palette') throw new DOMException('Full', 'QuotaExceededError')
      return write.call(this, key, value)
    }
  })
  await btn('青绿').click()
  await selected('青绿')
  await expect(page.locator('.appearance')).toContainText('无法保存外观')
  await page.evaluate(() => {
    localStorage.removeItem('midscene.theme')
    localStorage.removeItem('midscene.palette')
  })
  await scheme('light')
  console.log('PASS 10 theme variants, contrast, system and fixed modes, keyboard, storage, first paint and live guide')
}

export async function checkReplayTheme(page) {
  const { reportHTMLContent } = await import('@midscene/core/utils')
  const adapter = readFileSync('e2e/replay-viewer.js', 'utf8')
  const report = reportHTMLContent(JSON.stringify({ sdkVersion: '1', groupName: '外观检查', modelBriefs: [], executions: [] }))
  let loads = 0
  await page.route('**/fixture/replay/*', (route) => {
    loads++
    return route.fulfill({
      contentType: 'text/html',
      body: report.replace('<head>', () => '<head><script>' + adapter + '</script>'),
    })
  })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  await page.emulateMedia({ colorScheme: 'dark' })
  await btn('运行报告').click()
  await btn('Midscene 回放').click()
  const iframe = page.locator('iframe[title="Midscene 原版回放"]')
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-downloads')
  const app = iframe.contentFrame().locator('.page-container')
  await expect(app).toHaveAttribute('data-theme', 'dark')
  await app.evaluate((el) => {
    el.dataset.marker = 'same-viewer'
    window.dispatchEvent(new MessageEvent('message', { source: window, data: { type: 'midscene:theme', theme: 'light' } }))
    window.dispatchEvent(new MessageEvent('message', { source: parent, data: { type: 'midscene:theme', theme: 'unknown' } }))
  })
  await expect(app).toHaveAttribute('data-theme', 'dark')
  for (const colorScheme of ['light', 'dark', 'light']) {
    await page.emulateMedia({ colorScheme })
    await expect(app).toHaveAttribute('data-theme', colorScheme)
    await expect(app).toHaveAttribute('data-marker', 'same-viewer')
  }
  assert.equal(loads, 1)
  await app.press('Escape')
  await expect(iframe).toHaveCount(0)
  await btn('执行步骤').click()
  console.log('PASS isolated Midscene viewer switches both ways without reloading')
}
