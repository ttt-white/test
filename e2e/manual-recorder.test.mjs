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
