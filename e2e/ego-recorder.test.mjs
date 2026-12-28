import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { observeEgoActions } from './ego-runtime.mjs'

// Exercise the isolated world against the bundled test browser, without a
// personal ego profile. The caller remains the sole event queue consumer.
await test('Ego adapter records real scrolls and controls across navigation in the assigned tab only', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 680, height: 400 } })
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<body style="height:2500px"><button id="submit" style="margin-top:1250px">OK</button></body>',
    }),
  )
  await page.goto('http://local.invalid/')
  const cdp = await page.context().newCDPSession(page)
  const messages = []
  const observer = await observeEgoActions(
    { cdp: (method, args) => cdp.send(method, args), evaluate: (fn) => page.evaluate(fn) },
    true,
    (m) => messages.push(m),
  )
  cdp.on('Runtime.bindingCalled', (params) => observer.consume('Runtime.bindingCalled', params))
  await page.locator('#submit').click()
  await expect.poll(() => observer.events.length).toBe(2)
  assert.equal(observer.events[0].kind, 'scroll')
  assert.equal(observer.events[1].value, '#submit')
  assert.match(messages[0].scroll, /向下/)
  assert.ok(await page.evaluate(() => !window.__workbenchScroll && !window.__workbenchTarget))
  await page.reload()
  await page.locator('#submit').click()
  await expect.poll(() => observer.events.length).toBe(4)
  await page.evaluate(() => window.scrollTo(0, 94))
  await observer.flush()
  assert.equal(observer.events.at(-1).top, 94)
  await observer.stop()
  await page.reload()
  await page.locator('#submit').click()
  assert.equal(observer.events.length, 5)
})
