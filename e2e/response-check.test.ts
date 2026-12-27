import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { responseCheckCode } from '../src/lib/responseCheck.ts'

const form = {
  trigger: '#search',
  method: 'GET',
  status: '200',
  path: '/api/orders',
  field: 'data.list[0].title',
  target: '#order-title',
}
await test('joint validation waits for the UI response without issuing its own request', async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    let sent = 0
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/orders') {
        sent++
        await route.fulfill({ json: { data: { list: [{ title: '橘子' }] } } })
      } else
        await route.fulfill({
          contentType: 'text/html',
          body: '<button id="search" onclick="load()">Search</button><div id="order-title">empty</div><script>async function load(){const response=await fetch(\'/api/orders?p=1\');const json=await response.json();setTimeout(()=>document.querySelector(\'#order-title\').textContent=json.data.list[0].title,100)}</script>',
        })
    })
    await page.goto('http://local.invalid/')
    const execute = (code: string) =>
      Function(
        'page',
        'test',
        'expect',
        'return (async()=>{' + code + '})()',
      )(page, { step: (_: string, run: () => Promise<void>) => run() }, expect)
    await execute(responseCheckCode(form))
    assert.equal(sent, 1)
    assert.equal(await page.locator(form.target).innerText(), '橘子')
    await assert.rejects(execute(responseCheckCode({ ...form, field: 'data.list[0].absent' })), /未找到响应字段/)
    assert.equal(sent, 2)
  } finally {
    await browser.close()
  }
})
await test('joint validation accepts paths only and encodes selectors as literals', () => {
  for (const path of ['https://localhost/', '//other.test/', '/api?name=1', '/path#fragment', '/bad\\path', ''])
    assert.throws(() => responseCheckCode({ ...form, path }))
  for (const field of ['.title', 'title.', 'name[]', '[abc]', 'a..b']) assert.throws(() => responseCheckCode({ ...form, field }))
  for (const status of ['20', '600', ');', '200.0']) assert.throws(() => responseCheckCode({ ...form, status }))
  const trigger = '[data-testid="one"]'
  assert.ok(responseCheckCode({ ...form, trigger }).includes('page.locator(' + JSON.stringify(trigger) + ')'))
})
