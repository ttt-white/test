import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { buildDraft, readTarget, type Target } from './draft.ts'
import { observationLog, observeTargets, saveDraft, scrollTitle } from './record.ts'
import { flushScrollEvents, scrollPosition, type ScrollPosition } from './scroll.ts'

const tap = {
  type: 'Action Space',
  subType: 'Tap',
  status: 'finished',
  timing: { start: 20, end: 35 },
  param: { locate: { center: [20, 30] } },
}
const check = { type: 'Insight', subType: 'Assert', status: 'finished', timing: { start: 100, end: 110 } }
const clicked = (value: string, at: number): Target => ({ kind: 'pointerdown', by: 'css', value, at })
const scroll = (at: number): ScrollPosition => ({ kind: 'scroll', target: '#panel', frame: '', at, left: 72, top: 553, dy: 1 })
const expected = '页面显示「完成」'

await test('preserve assertion-only runs and DOM-only actions without turning plans into clicks', () => {
  const plan = { name: 'Act - 点击「支付」', tasks: [{ ...tap, type: 'Planning', subType: 'Plan' }] }
  assert.equal(buildDraft([plan], []), '')
  const script = buildDraft([plan, { name: 'Assert - ' + expected, tasks: [check] }], [])
  assert.match(script, /完成.*toBeVisible/)
  assert.doesNotMatch(script, /click|支付|throw new/)
  const dom = buildDraft([], [clicked('#save', 1), scroll(2), clicked('#back', 3)], '不再显示「错误」')
  assert.match(dom, /#save.*click\(\)[\s\S]+#panel.*scrollTo[\s\S]+#back.*click\(\)[\s\S]+错误.*toBeHidden/)
  assert.doesNotMatch(dom, /throw new/)
  assert.match(buildDraft([], [], '页面没有显示 Error'), /not\.toContainText|toBeHidden/)
  assert.match(buildDraft([], [clicked('#next', 1)]), /未到达断言/)
})

await test('merge incomplete SDK action streams and trusted DOM events without repeated actions', () => {
  const ex = { id: 'a', name: 'Act - 选择', tasks: [tap] }
  const script = buildDraft(
    [ex, ex, { name: 'Assert', tasks: [{ ...check, param: { assertion: expected } }] }],
    [
      clicked('#early', 10),
      clicked('#submit', 25),
      { ...clicked('#submit', 26), kind: 'change' },
      clicked('#box', 55),
      { ...clicked('#box', 56), kind: 'change', checked: true },
      { ...clicked('#panel', 60), kind: 'keydown', key: 'Enter' },
      clicked('#again', 70),
    ],
  )
  assert.equal(script.match(/\.click\(/g)?.length, 3)
  assert.equal(script.match(/\.check\(/g)?.length, 1)
  assert.match(script, /#early[\s\S]+#submit[\s\S]+#box[\s\S]+press\("Enter"\)[\s\S]+#again[\s\S]+完成.*toBeVisible/)
  assert.doesNotMatch(script, /page.mouse|throw new/)
})

await test('actual scroll offsets supersede SDK approximations and preserve direction changes', () => {
  const task = { ...tap, subType: 'Scroll', param: { scrollType: 'scrollToLeft', locate: { center: [120, 50] } } }
  const ex = { name: 'Act - 滚动', tasks: [task] }
  const script = buildDraft([ex], [scroll(26)], expected)
  assert.match(script, /#panel.*scrollTo.*left: 72, top: 553/)
  assert.doesNotMatch(script, /wheel|mouse.move/)
  assert.match(buildDraft([ex], [], expected), /move\(120, 50\)[\s\S]+wheel\(-100000, 0\)/)
  const log = observationLog()
  for (const [top, dy] of [
    [50, 1],
    [240, 1],
    [150, -1],
  ])
    void log.scroll({ ...scroll(0), top, dy }, false)
  assert.equal(log.events.length, 2)
  assert.match(scrollTitle(log.events[1] as ScrollPosition), /区域.*向上/)
  assert.equal(scrollPosition({ ...scroll(0), left: '0);oops()' }, false), undefined)
  assert.equal(scrollPosition({ ...scroll(0), top: Infinity }, false), undefined)
  assert.equal(scrollPosition({ ...scroll(0), frame: 'iframe#untrusted' }, false), undefined)
})

await test('omit sensitive data, ignore invalid fields and keep user strings inert', async () => {
  const secret = 'PRIVATE_VALUE'
  const input = { ...tap, subType: 'Input', param: { value: secret, locate: { description: '文本框' } } }
  const hidden = readTarget({ ...clicked('#field', 22), kind: 'input', private: true, option: secret, key: 'A' }, 22)!
  assert.doesNotMatch(JSON.stringify(hidden), /PRIVATE_VALUE|#field/)
  const draft = buildDraft(
    [{ name: 'Act - 先点击再填写 ' + secret, tasks: [{ ...tap, timing: { start: 1, end: 15 } }, input] }],
    [hidden],
    expected,
  )
  assert.doesNotMatch(draft, /PRIVATE_VALUE/)
  assert.match(draft, /补充密码/)
  assert.doesNotMatch(buildDraft([{ name: '输入验证码 ' + secret, tasks: [input] }], [], expected), /PRIVATE_VALUE/)
  assert.equal(readTarget({ ...clicked('demo', 1), kind: 'keydown', key: 'a' }, 10), undefined)
  const bad = "\"); throw Error('injected'); //\n\u2028throw Error()"
  const code = buildDraft([{ name: 'Act - ' + bad, tasks: [tap] }], [clicked(bad, 22)], expected)
  let selector = ''
  const page = {
    locator: (s: string) => {
      selector = s
      return { click() {} }
    },
    getByText: () => ({ filter: () => ({ first() {} }) }),
  }
  await Function('page', 'expect', 'return (async()=>{' + code + '})()')(page, () => ({ toBeVisible() {} }))
  assert.equal(selector, bad)
  const skipped = buildDraft([{ name: 'AI', tasks: [{ ...tap, subType: 'RunCode', param: { value: bad } }] }], [], expected)
  assert.doesNotMatch(skipped, /injected/)
  assert.match(skipped, /请补充此操作/)
})

await test('recover split legacy groups even alongside malformed dumps and damaged target logs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'draft-replay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const html = join(dir, 'midscene.html')
  const tag = (id: string, executions: unknown) =>
    '<script type="midscene_web_dump" data-group-id="' +
    id +
    '">' +
    JSON.stringify({ groupName: id + ' · 执行', executions }) +
    '</script>'
  const ex = { name: 'Act - 点击', id: 'x', tasks: [tap] }
  writeFileSync(
    html,
    [
      tag('1', [{ ...ex, tasks: [{ ...tap, status: 'pending' }] }]),
      '<script type="midscene_web_dump" data-group-id="2">{</script>',
      tag('1', [ex, ex]),
      tag('1', [{ name: 'Assert - ' + expected, id: 'y', tasks: [check] }]),
      tag('2', [
        {
          name: 'Assert - 页面显示成功',
          tasks: [null, { ...check, recorder: {}, timing: { start: 'bad' }, usage: { total_tokens: 'invalid' } }],
        },
      ]),
    ].join('\n'),
  )
  writeFileSync(join(dir, 'targets-0.json'), '{')
  const { frames, scripts } = JSON.parse(execFileSync(process.execPath, ['e2e/replay.mjs', html], { encoding: 'utf8' }))
  assert.equal(frames.length, 3)
  assert.equal(scripts[0].match(/click\(/g).length, 1)
  assert.match(scripts[0], /完成.*toBeVisible/)
  assert.match(scripts[1], /成功.*toBeVisible/)
  assert.equal(frames[2].tokens, 0)
})

await test('trusted page and frame events yield a replayable DOM-only draft without collecting typed text', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 720, height: 480 } })
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html;charset=utf-8',
      body:
        new URL(r.request().url()).pathname === '/'
          ? '<iframe id="form" src="/form"></iframe><iframe id="other" src="https://other.invalid/form"></iframe><output></output><input id="q"><input type="password" id="pwd">'
          : '<main style="height:1350px"><button style="margin-top:750px" id="submit" onclick="parent.document.querySelector(\'output\').textContent=\'完成\'">提交</button></main>',
    }),
  )
  const { events } = await observeTargets(page)
  await page.goto('https://demo.invalid/')
  await page
    .frameLocator('#other')
    .locator('body')
    .evaluate(() => scrollTo(0, 600))
  await page.frameLocator('#form').locator('#submit').click()
  await expect(page.locator('output')).toHaveText('完成')
  const script = buildDraft([], events, expected)
  assert.match(script, /iframe#form.*scrollTo[\s\S]+iframe#form.*click/)
  assert.doesNotMatch(script, /iframe#other|throw new/)
  await page.reload()
  await Function('page', 'expect', 'return (async()=>{' + script + '})()')(page, expect)
  await page.locator('#q').fill('private-label-value')
  await page.locator('#pwd').fill('test-credential')
  await expect.poll(() => events.some((e) => e.kind === 'input' && !!e.private)).toBeTruthy()
  assert.doesNotMatch(JSON.stringify(events), /private-label-value|test-credential|#pwd/)
})

await test('local YAML steps survive an empty SDK dump and never paste page code into a Playwright draft', async () => {
  const { runYamlSteps } = await import('./yaml.ts')
  const yaml: import('./yaml.ts').CompletedYamlStep[] = []
  await runYamlSteps(
    'tasks: [{flow: [{sleep: 15},{javascript: "window.UNSAFE = 1"},{aiAssert: 页面显示保存成功}]}]',
    undefined,
    async (_, run) => run(),
    async () => {},
    yaml,
  )
  const script = buildDraft([], [], '', yaml)
  assert.match(script, /waitForTimeout\(15\)[\s\S]+补充 YAML[\s\S]+保存成功.*toBeVisible/)
  assert.doesNotMatch(JSON.stringify(yaml) + script, /UNSAFE/)
  assert.equal(yaml.length, 3)
  await assert.rejects(
    runYamlSteps(
      'tasks: [{flow: [{sleep: 30}]}]',
      undefined,
      async (_, run) => run(),
      async () => {
        throw Error('interrupted')
      },
      yaml,
    ),
  )
  assert.equal(yaml.length, 3)
})

await test('lazy lists replay the loading sequence while restored searches stay out of the draft', async (t) => {
  const { revealMenuEntry } = await import('./menu-visibility.ts')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 600, height: 360 } })
  const log = await observeTargets(page)
  const html =
    '<main id="list" style="height:150px;overflow:auto"><div style="height:300px"></div></main><output></output>' +
    '<script>const list=document.querySelector("main"),box=list.firstChild;let round=0;list.onscroll=()=>{if(round>=3||list.scrollTop+list.clientHeight<box.offsetHeight-50)return;box.style.height=box.offsetHeight+120+"px";if(++round===3){const button=document.createElement("button");button.id="more";button.innerText="继续加载"; button.onclick=()=>document.querySelector("output").innerText="完成";list.append(button)}};</script>'
  await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html;charset=utf-8', body: html }))
  await page.goto('https://lazy.invalid/')
  const reveal = (label: string) => log.search(() => revealMenuEntry(page, '点击「' + label + '」'))
  assert.ok(await reveal('继续加载'))
  const positions = log.events.length
  assert.ok(positions >= 3)
  await page.locator('#more').click()
  const count = log.events.length
  assert.equal(await reveal('不存在目标'), false)
  assert.equal(log.events.length, count)
  const script = buildDraft([], log.events, expected)
  assert.match(script, /等待列表更新/)
  assert.equal(script.match(/\.click\(/g)?.length, 1)
  await page.reload()
  page.setDefaultTimeout(2500)
  await Function('page', 'expect', 'return (async()=>{' + script + '})()')(page, expect)
  await expect(page.locator('output')).toHaveText('完成')
})

await test('keep unrelated scrolls during unsuccessful lookup and flag a truncated draft before any action', async () => {
  const log = observationLog()
  const move = (target: string, top: number) => log.scroll({ frame: '', target, left: 0, top, dy: 1 }, false)
  await move('#list', 120)
  await log.search(async () => {
    await move('#list', 240)
    await move('#feed', 512)
    await move('#list', 120)
    return false
  })
  assert.deepEqual(
    log.events.map((e) => e.kind === 'scroll' && [e.target, e.top]),
    [
      ['#list', 120],
      ['#feed', 512],
    ],
  )
  for (let i = 2; i < 2000; i++) log.target(clicked('#one', i), false)
  assert.equal(log.events.length, 2000)
  assert.ok(!log.events.at(-1)?.truncated)
  log.target(clicked('#last', 2000), false)
  assert.equal(log.events.length, 2000)
  const body = buildDraft([], log.events, expected)
  assert.match(body, /记录上限/)
  assert.ok(body.indexOf('记录上限') < body.indexOf('scrollTo('))
})

await test('handle missing SDK timings, partial assertions and multiple quoted outcomes', () => {
  const ex = {
    name: '操作',
    tasks: [
      { ...tap, subType: 'Scroll', timing: undefined },
      { ...tap, subType: 'DoubleClick', timing: undefined },
      { ...check, status: 'running', param: { assertion: '页面显示「错误的断言」' } },
    ],
  }
  const script = buildDraft([ex], [scroll(5), clicked('#confirm', 10), clicked('#confirm', 20)], '页面显示『完成』和「保存成功」')
  assert.equal(script.match(/dblclick/g)?.length, 1)
  assert.equal(script.match(/toBeVisible/g)?.length, 2)
  assert.match(buildDraft([], [], '页面显示「没有数据」'), /没有数据.*toBeVisible/)
  assert.doesNotMatch(script, /\.click\(|mouse.wheel|错误的断言|throw new/)
  assert.match(script, /scrollTo[\s\S]+dblclick[\s\S]+完成.*toBeVisible[\s\S]+保存成功.*toBeVisible/)
  for (const goal of ['点击「提交」后显示「保存成功」', '「提交」按钮已禁用', '显示「成功」或者「已保存」']) {
    const code = buildDraft([], [], goal)
    assert.match(code, /请把上面的中文预期/)
    assert.doesNotMatch(code, /toBeVisible/)
  }
})

await test('flush final scroll-only changes, even without a subsequent pointer action', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 420 } })
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><main id="list" style="overflow:auto;height:200px"><div style="height:5000px"></div></main>',
    }),
  )
  const log = await observeTargets(page)
  await page.goto('https://local.invalid')
  await page.evaluate(() => document.querySelector('main')!.scrollTo(0, 1440))
  await flushScrollEvents(page)
  const body = buildDraft([], log.events, expected)
  assert.match(body, /#list.*scrollTo.*top: 1440/)
  assert.doesNotMatch(body, /click|throw new/)
  await page.close()
  await flushScrollEvents(page)
  await flushScrollEvents({ evaluate: () => new Promise(() => {}) })
})

await test('a failed SDK dump still yields a private per-case body with observed actions and the completed expectation', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-draft-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const unavailable = {
    get dump(): never {
      throw Error('unavailable')
    },
  }
  saveDraft(dir, 2, unavailable, [scroll(3), clicked('#submit', 4)], expected)
  assert.deepEqual(readdirSync(dir).sort(), ['playwright-2.json', 'targets-2.json'])
  const path = join(dir, 'playwright-2.json')
  const { script } = JSON.parse(readFileSync(path, 'utf8'))
  assert.match(script, /从浏览器事件恢复[\s\S]+scrollTo[\s\S]+#submit.*click[\s\S]+完成.*toBeVisible/)
  if (process.platform !== 'win32')
    for (const file of readdirSync(dir)) assert.equal(statSync(join(dir, file)).mode & 0o777, 0o600)
})
