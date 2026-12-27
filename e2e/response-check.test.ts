import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { test } from 'node:test'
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

await test('disambiguate UI requests and preserve exact numbers without leaking values', async () => {
  assert.throws(() => responseCheckCode({ ...form, query: 'api_key=abc' }), /凭据/)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/orders')
        return route.fulfill({
          contentType: 'application/json',
          body: '{"id":' + (url.searchParams.get('p') === '1' ? '1234567890123456789' : '1234567890123456790') + '}',
        })
      return route.fulfill({
        contentType: 'text/html',
        body: `<button id="search" onclick="load()">search</button><div id="order-title">1234567890123456789</div>
      <script>function load(){for(const i of [1,2])fetch('/api/orders?p='+i+'&k=a&k=b')}</script>`,
      })
    })
    await page.goto('https://local.invalid/')
    const execute = (query: string) =>
      Function(
        'page',
        'test',
        'expect',
        'return (async()=>{' + responseCheckCode({ ...form, field: 'id', query }) + '})()',
      )(page, { step: (_: string, fn: () => Promise<void>) => fn() }, expect.configure({ timeout: 500 }))
    await execute('p=1')
    await assert.rejects(execute(''), /多个请求|页面文本与响应字段不一致/)
    await assert.rejects(execute('p=2'), /页面文本与响应字段不一致/)
    await page.locator('#order-title').evaluate((n) => (n.textContent = '1234567890123456800'))
    await assert.rejects(execute('p=2'), /页面文本与响应字段不一致/)
    await page.locator('#order-title').evaluate((n) => (n.textContent = '1234567890123456790'))
    await execute('k=a&k=b&p=2')
  } finally {
    await browser.close()
  }
})
