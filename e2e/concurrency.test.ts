import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { batchPlan, readWorkerLimits, workerKeys } from '../src/lib/concurrency.ts'
import { isTodoExample, todoInitScript } from './todo.ts'

await test('ego lite starts in parallel even after sequential Chromium runs', () => {
  const saved = new Map<string, string>()
  const limits = () => readWorkerLimits({ getItem: (key) => saved.get(key) ?? null })
  assert.deepEqual(limits(), { chromium: 1, ego: 4 })
  saved.set('midscene.workers', '1')
  assert.deepEqual(batchPlan(4, limits().ego), { workers: 4, label: '并行运行 4 条' })
  assert.deepEqual(batchPlan(5, limits().ego), { workers: 4, label: '运行 5 条 · 并行 4 条' })
  for (const count of [1, 2, 3]) assert.equal(batchPlan(count, limits().ego).workers, count)
  saved.set(workerKeys.ego, '1')
  saved.set(workerKeys.chromium, '3')
  assert.deepEqual(limits(), { chromium: 3, ego: 1 })
  assert.deepEqual(batchPlan(4, limits().ego), { workers: 1, label: '顺序运行 4 条' })
  saved.set(workerKeys.ego, '2')
  assert.equal(batchPlan(5, limits().ego).workers, 2)
  saved.set(workerKeys.ego, '17')
  assert.equal(batchPlan(26, limits().ego).workers, 17)
  assert.equal(batchPlan(6, limits().ego).workers, 6)
  for (const invalid of ['-1', '0', '2.5', '1e2', '9007199254740992', 'NaN']) {
    saved.set(workerKeys.ego, invalid)
    assert.deepEqual(limits(), { chromium: 3, ego: 4 })
  }
})

await test('only the original TodoMVC examples use a temporary list', () => {
  const url = 'https://demo.playwright.dev/todomvc/'
  for (const id of ['todo-add', 'todo-complete', 'todo-filter']) assert.ok(isTodoExample({ id, url }))
  assert.equal(isTodoExample({ id: 'copy', url }), false)
  assert.equal(isTodoExample({ id: 'todo-add', url: 'https://example.com/' }), false)
})

await test('parallel and reused TodoMVC tabs preserve existing data and see their own lists', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext()
  // All pages are synthetic, including the one that simulates existing user data.
  await context.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>test</title>' }))
  const url = 'https://demo.playwright.dev/todomvc/'
  const original = await context.newPage()
  await original.goto(url)
  await original.evaluate(() => {
    localStorage.setItem('react-todos', 'existing')
    localStorage.setItem('unrelated', 'shared')
  })
  const pages = await Promise.all(
    ['a', 'b', 'c'].map(async (id) => {
      const page = await context.newPage()
      const cdp = await context.newCDPSession(page)
      await cdp.send('Page.enable')
      const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: todoInitScript(id) })
      await page.goto(url)
      assert.equal(await page.evaluate(() => localStorage.getItem('react-todos')), null)
      await page.evaluate((value) => localStorage.setItem('react-todos', value), id)
      await page.reload()
      assert.equal(await page.evaluate(() => localStorage.getItem('react-todos')), id)
      assert.equal(await page.evaluate(() => localStorage.getItem('unrelated')), 'shared')
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      return page
    }),
  )
  const reused = pages[0]!
  await reused.addInitScript({ content: todoInitScript('next') })
  await reused.goto(url)
  assert.equal(await reused.evaluate(() => localStorage.getItem('react-todos')), null)
  await reused.evaluate(() => localStorage.removeItem('react-todos'))
  await reused.goto('https://demo.playwright.dev/other/')
  for (const page of [original, reused]) assert.equal(await page.evaluate(() => localStorage.getItem('react-todos')), 'existing')
})
