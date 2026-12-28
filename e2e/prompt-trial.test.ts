import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { browserPreview } from '../src/lib/browserPreview.ts'
import { trialPlan, playwrightSpec, addVisibleCheck } from '../src/lib/promptTrial.ts'
import {
  legacyTrialLimit,
  readReplanning,
  replanningInput,
  replanningLabel,
  saveLegacyTrialLimit,
} from '../src/lib/replanning.ts'

const url = 'https://example.invalid/cart?a=1,2&b=3#list'
await test('single prompt, multiple actions, explicit outcome and local trial preview', () => {
  const { trial, issue } = trialPlan('', '打开 ' + url + '，搜索商品\n点击确认提交，验证页面显示「保存成功」', '')
  assert.equal(issue, '')
  assert.deepEqual(trial, { url, steps: '搜索商品\n点击确认提交', expected: '页面显示「保存成功」' })
  assert.equal(trialPlan(url, '点击按钮并验证页面显示「完成」', '我的条件').trial.expected, '我的条件')
  assert.equal(trialPlan('', 'visit ' + url + ', click Save, verify success', '').trial.url, url)
  assert.equal(trialPlan(url, '点击按钮，确认提交\n点击完成', '').trial.steps, '点击按钮，确认提交\n点击完成')
  const preview = browserPreview(
    { cases: [], projects: [], providers: [], selected: 'env' },
    { trial, browser: 'headless', workers: 1 },
  )
  assert.equal(preview.cases.length, 1)
  assert.equal(preview.cases[0]?.url, url)
  assert.equal(preview.cases[0]?.usesAI, true)
  assert.equal(preview.replanningLimit, 0)
})
await test('trial limits inherit a saved default, allow explicit uncapped actions and leave scripts alone', () => {
  const library = { cases: [], projects: [], providers: [], selected: 'env', replanningLimit: 32 }
  const { trial } = trialPlan(url, '点击按钮', '完成')
  assert.equal(browserPreview(library, { trial }).replanningLimit, 32)
  for (const n of [0, 1, 20, 50, Number.MAX_SAFE_INTEGER]) {
    assert.equal(readReplanning(replanningInput(n)), n)
    assert.equal(browserPreview(library, { trial: { ...trial, replanningLimit: n } }).replanningLimit, n)
  }
  assert.equal(browserPreview(library, { trial: { ...trial, script: 'await page.title()' } }).replanningLimit, undefined)
  assert.equal(readReplanning(replanningInput()), undefined)
  assert.equal(replanningLabel(0), '不限轮次')
  assert.equal(replanningLabel(25), '25 轮')
  for (const rounds of ['', '0', '0.1', '3e2', '300 ', '-1', 'Infinity', '9007199254740992']) {
    assert.equal(readReplanning({ mode: 'custom', rounds }), null)
  }
  const store = new Map<string, string>()
  const storage = {
    setItem: (k: string, value: string) => store.set(k, value),
    removeItem: (k: string) => store.delete(k),
    getItem: (k: string) => store.get(k) ?? null,
  }
  for (const n of [undefined, 51, 0, undefined]) {
    saveLegacyTrialLimit(storage, n)
    assert.equal(legacyTrialLimit(storage), n)
  }
  assert.equal(store.size, 0)
})
await test('invalid, conflicting and credential-bearing destinations are refused', () => {
  for (const address of ['', 'file:///tmp/path', 'https://user:pass@example.invalid', 'not a url'])
    assert.ok(trialPlan(address, '点击按钮', '').issue)
  assert.ok(trialPlan(url, '打开 https://different.invalid，提交', '').issue)
  assert.ok(trialPlan('', url, '').issue)
  assert.equal(trialPlan(url, '搜索 https://other.invalid', '').trial.url, url)
})
await test('standalone export keeps names and navigation URLs as string literals', () => {
  const name = '"收益"\n含换行',
    code = 'await expect(page).toHaveTitle("A")'
  const spec = playwrightSpec(name, url, code)
  assert.ok(spec.includes(JSON.stringify(name)) && spec.includes(JSON.stringify(url)) && spec.includes(code))
})
await test('Chinese outcome conversion checks visible text and never treats a goal as its own proof', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trial-replay-'))
  try {
    const report = join(dir, 'midscene.html')
    const results = ['页面显示保存成功', '弹窗不再显示错误', '根据页面上的可见结果，确认以下目标已达成。点击「保存」']
    writeFileSync(
      report,
      results
        .map((expected, i) => {
          const dump = {
            executions: [
              {
                name: 'Act - 点击',
                tasks: [{ type: 'Action Space', status: 'finished', subType: 'Tap', param: { locate: { center: [1, 2] } } }],
              },
              { name: 'Assert - ' + expected, tasks: [{ type: 'Insight', status: 'finished', subType: 'Assert', output: true }] },
            ],
          }
          return (
            '<script type="midscene_web_dump" data-group-id="' +
            i +
            '" playwright_test_title="' +
            (i + 1) +
            '">' +
            JSON.stringify(dump) +
            '</script>'
          )
        })
        .join('\n'),
    )
    const { scripts } = JSON.parse(execFileSync(process.execPath, ['e2e/replay.mjs', report], { encoding: 'utf8' }))
    assert.match(scripts[0], /保存成功.*toBeVisible/)
    assert.match(scripts[1], /错误.*toBeHidden/)
    assert.match(scripts[2], /throw new Error/)
    const text = '保存成功 "OK"'
    const fixed = addVisibleCheck(scripts[2], text)
    assert.ok(fixed.includes(JSON.stringify(text)))
    assert.match(fixed, /toBeVisible/)
    assert.doesNotMatch(fixed, /throw new Error/)
    assert.equal(addVisibleCheck(fixed, '其他'), fixed)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
