import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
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
    assert.equal(lines.length, 5, script())
    assert(!/do-not-record|password|pwd|Green/.test(script()))
    assert.match(lines[0], /fill\(''\)/)
    assert.match(lines[1], /press\('Enter'\)/)
    assert.equal(lines[2], 'await page.getByTestId("add").click()')
    assert.equal(lines[3], 'await page.locator("#opt").check()')
    assert.equal(lines[4], 'await page.locator("#color").selectOption({index: 1})')
    // Replay on the same temporary fixture with an explicitly supplied test value.
    const replay = script().replace("fill('')", "fill('fixture-data')")
    await page.goto('http://fixture.invalid/')
    await Function('page', 'return (async()=>{' + replay + '})()')(page)
    assert.equal(await page.locator('#q').inputValue(), 'fixture-data')
    assert.equal(await page.getByTestId('add').textContent(), '1')
    assert.equal(await page.locator('#pwd').inputValue(), '')
    assert(await page.locator('#opt').isChecked())
    assert.equal(await page.locator('#color').inputValue(), 'Green')
  } finally {
    await browser.close()
  }
})
