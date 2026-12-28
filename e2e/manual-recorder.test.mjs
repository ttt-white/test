import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { recordActions } from './manual-recorder.mjs'

await test('manual recording is same-origin, emits safe selectors and omits typed values', async () => {
  const headed = process.env.WORKBENCH_CAPTURE_HEADED === '1'
  const stable =
    headed && process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  const browser = await chromium.launch({ headless: !headed, ...(stable ? { channel: 'chrome' } : {}) })
  try {
    const page = await browser.newPage()
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<input id="q"><button data-testid="add" onclick="this.textContent=1">Go</button><input type="password" id="pwd"><input id="opt" type="checkbox"><select id="color"><option>Red</option><option>Green</option></select>',
      }),
    )
    const script = await recordActions(page, 'http://fixture.invalid')
    await page.goto('http://fixture.invalid')
    await page.locator('#q').pressSequentially('do-not-record')
    await page.locator('#q').press('Enter')
    await page.locator('#pwd').fill('not-a-real-password')
    await page.getByRole('button').click()
    await page.locator('#opt').check()
    await page.locator('#color').press('g')
    await page.goto('http://other.invalid')
    await page.getByRole('button').click()
    const lines = script().split('\n')
    assert.equal(lines.length, 11, script())
    assert(!/do-not-record|password|pwd|Green/.test(script()))
    assert.match(lines[0], /fill\(''\)/)
    assert.match(lines[1], /press\('Enter'\)/)
    assert.equal(lines[2], 'await page.getByTestId("add").click()')
    assert.equal(lines[3], 'await page.locator("#opt").check()')
    assert.ok(script().includes('selectOption({ value: option })'))
    assert.doesNotMatch(script(), /index:/)
    // Replay on the same temporary fixture with an explicitly supplied test value.
    const replay = script().replace("fill('')", "fill('fixture-data')").replace("const option = ''", "const option = 'Green'")
    await page.goto('http://fixture.invalid/')
    await page.locator('#color').evaluate((node) => node.children[1].before(new Option('Blue')))
    await Function('page', 'expect', 'return (async()=>{' + replay + '})()')(page, expect)
    assert.equal(await page.locator('#q').inputValue(), 'fixture-data')
    assert.equal(await page.getByTestId('add').textContent(), '1')
    assert.equal(await page.locator('#pwd').inputValue(), '')
    assert(await page.locator('#opt').isChecked())
    assert.equal(await page.locator('#color').inputValue(), 'Green')
  } finally {
    await browser.close()
  }
})

test('same origin frame, assertions and cross origin exclusion', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const read = await recordActions(page, 'https://local.invalid')
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body:
          new URL(route.request().url()).pathname === '/'
            ? '<iframe id="a" src="/a"></iframe><iframe id="b" src="https://other.invalid/b"></iframe>'
            : '<button onclick="this.remove()">Private text</button>',
      }),
    )
    await page.goto('https://local.invalid/')
    const button = page.frameLocator('#a').getByRole('button')
    await button.click({ modifiers: ['Alt'] })
    await button.click({ modifiers: ['Alt', 'Shift'] })
    await page.frameLocator('#b').getByRole('button').click()
    await button.click()
    await expect.poll(() => read()).toContain('.click()')
    assert.ok(read().includes('frameLocator("iframe#a").getByRole("button")'))
    assert.match(read(), /toBeVisible/)
    assert.match(read(), /toHaveText/)
    assert.doesNotMatch(read(), /Private text|iframe#b/)
  } finally {
    await browser.close()
  }
})

test('manual page, nested horizontal and iframe scrolls replay in order, without recording other origins', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } })
  await page.route('**/*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body:
        new URL(route.request().url()).pathname === '/'
          ? '<body style="height:2100px;margin:0"><div style="height:1000px"></div><div id="grid" style="overflow:auto;width:300px;height:130px"><div style="width:1500px;height:650px"><button id="go" style="margin:320px 0 0 520px" onclick="this.dataset.done=1">Go</button></div></div><iframe id="inner" src="/frame"></iframe><iframe id="outside" src="https://other.invalid/frame"></iframe></body>'
          : '<body style="height:3200px"></body>',
    }),
  )
  const read = await recordActions(page, 'https://fixture.invalid')
  await page.goto('https://fixture.invalid/')
  await page.evaluate(() => window.scrollTo(0, 955))
  await expect.poll(read).toContain('top: 955')
  await page.locator('#grid').evaluate(async (grid) => {
    for (const pos of [150, 225, 278]) {
      grid.scrollTo(405, pos)
      await new Promise(requestAnimationFrame)
    }
  })
  await expect.poll(read).toContain('top: 278')
  await page.locator('#go').click()
  await page
    .frameLocator('#outside')
    .locator('body')
    .evaluate(() => window.scrollTo(0, 2026))
  await page
    .frameLocator('#inner')
    .locator('body')
    .evaluate(() => window.scrollTo(0, 684))
  await expect.poll(read).toContain('top: 684')
  const body = read()
  assert.match(body, /window.scrollTo[\s\S]+#grid.*left: 405, top: 278[\s\S]+#go.*click\(\)[\s\S]+iframe#inner.*top: 684/)
  assert.doesNotMatch(body, /2026|outside|top: (150|225)/)
  await page.goto('https://fixture.invalid/?rerun')
  await Function('page', 'return (async()=>{' + body + '})()')(page)
  assert.equal(await page.locator('#go').getAttribute('data-done'), '1')
  assert.equal(await page.evaluate(() => window.scrollY), 955)
  assert.deepEqual(await page.locator('#grid').evaluate((el) => [el.scrollLeft, el.scrollTop]), [405, 278])
  assert.equal(
    await page
      .frameLocator('#inner')
      .locator('body')
      .evaluate(() => window.scrollY),
    684,
  )
})

test('real wheel and keyboard scrolls retain both axes, reversals and a final position without clicks', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><style>body{margin:0; height:4000px}section{width:400px;height:180px;overflow:auto}</style><section id="grid"><div style="height:1600px;width:1200px"></div></section>',
    }),
  )
  const read = await recordActions(page, 'https://local.invalid')
  await page.goto('https://local.invalid/')
  await page.mouse.move(120, 60)
  await page.mouse.wheel(200, 350)
  await expect.poll(read).toContain('left: 200, top: 350')
  await page.mouse.wheel(-110, -100)
  await expect.poll(read).toContain('left: 90, top: 250')
  await page.mouse.move(520, 280)
  await page.keyboard.press('End')
  await expect.poll(read).toContain('top: 3600')
  const script = read()
  assert.match(script, /#grid.*left: 200, top: 350[\s\S]+#grid.*left: 90, top: 250[\s\S]+window.scrollTo.*top: 3600/)
  assert.doesNotMatch(script, /click|fill/)
  await page.goto('https://local.invalid/replay')
  await Function('page', 'return (async()=>{' + script + '})()')(page)
  assert.deepEqual(await page.locator('#grid').evaluate((el) => [el.scrollLeft, el.scrollTop, window.scrollY]), [90, 250, 3600])
})
