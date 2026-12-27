import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { nativeWindow, withService } from './native-workbench.mjs'
import { chromium, expect } from '@playwright/test'
import { preview } from 'vite'
import { prepareFixture, measureFixture } from './workbench-metrics.mjs'
import { appName } from '../src/brand.ts'

const scenarios = [{ size: 1000 }, { size: 5000 }, { size: 1000, history: true }]
const rounds = 5
const p95 = (values) => (values.length ? values.toSorted((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1] : null)
const desktop = process.argv.includes('--desktop')
const native = desktop || process.argv.includes('--webview')
const run = promisify(execFile)
async function desktopSamples() {
  const source = resolve('build/portable/darwin-' + process.arch, appName + '.app')
  if (!existsSync(source)) throw Error('请先在 macOS 运行 pnpm build:portable')
  const cwd = mkdtempSync(join(tmpdir(), 'workbench-portable-'))
  try {
    const app = join(cwd, appName + '.app')
    cpSync(source, app, { recursive: true, verbatimSymlinks: true })
    await run('/usr/bin/codesign', ['--verify', '--strict', app])
    const exe = join(app, 'Contents', 'MacOS', appName)
    const openWindow = await nativeWindow(cwd)
    const samples = []
    for (const scenario of scenarios) {
      const id = scenario.history ? 'history' : String(scenario.size)
      const home = join(cwd, id)
      const env = { HOME: cwd, TMPDIR: cwd, PATH: '/usr/bin:/bin', MIDSCENE_WORKBENCH_HOME: home, LANG: 'en_US.UTF-8' }
      const { library, records } = prepareFixture({ ...scenario, files: true })
      mkdirSync(home)
      writeFileSync(join(home, 'node-path'), join(cwd, 'missing', 'node'))
      writeFileSync(join(home, 'workspace.json'), JSON.stringify(library))
      for (const row of records) {
        const dir = join(home, 'runs', row.id)
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'result.json'), JSON.stringify(row))
      }
      // Keep a single real service per library. Each round starts a private
      // renderer, binding and connection. The history index can stay warm.
      await withService(exe, env, async () => {
        for (let i = 0; i < rounds; i++) {
          console.log('MyGo', id, i + 1, '/', rounds)
          samples.push(await openWindow(env, id))
        }
      })
    }
    return samples
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
async function webViewSamples(url) {
  if (process.platform !== 'darwin') throw Error('WKWebView requires macOS')
  const dir = mkdtempSync(join(tmpdir(), 'workbench-wk-'))
  try {
    const executable = join(dir, 'measure')
    const scripts = join(dir, 'metrics.json')
    const tasks = scenarios.flatMap((scenario) =>
      Array(rounds)
        .fill(scenario)
        .map((config) =>
          [
            'const report=value=>window.webkit.messageHandlers.results.postMessage(value)',
            'try{(' + prepareFixture.toString() + ')(' + JSON.stringify(config) + ')',
            'window.addEventListener("load",()=>(' +
              measureFixture.toString() +
              ')(' +
              JSON.stringify(config) +
              ').then(report,e=>report(String(e))))',
            '}catch(e){report(String(e))}',
          ].join(';'),
        ),
    )
    writeFileSync(scripts, JSON.stringify(tasks))
    await run('/usr/bin/swiftc', ['-parse-as-library', 'scripts/benchmark-webview.swift', '-o', executable], { timeout: 90000 })
    return JSON.parse((await run(executable, [url, scripts], { timeout: 180000 })).stdout)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const server = desktop
  ? null
  : await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 0, strictPort: false, open: false } })
const url = server?.resolvedUrls.local[0]
const browser = native ? null : await chromium.launch({ headless: true })
async function exerciseTree(page, size) {
  const group = page.locator('.project-toggle').first()
  await group.focus()
  await page.keyboard.press('End')
  await expect(page.locator('.case-link:focus')).toContainText(String(size - 1).padStart(5, '0'))
  await page.keyboard.press('Home')
  await expect(group).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('ArrowRight')
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await page.getByText('全选', { exact: true }).click()
  await expect(page.getByRole('button', { name: '清空已选 (' + size + ')' })).toBeVisible()
  await page.getByText('全选', { exact: true }).click()
  await page.keyboard.press('Control+f')
  await expect(page.getByLabel('搜索用例')).toBeFocused()
  const tree = page.locator('.project-tree')
  await tree.evaluate((el) => {
    el.scrollTop = 3200
  })
  await expect(page.locator('[data-list-index="100"]')).toBeVisible()
  await page.getByRole('navigation').getByRole('button', { name: '运行环境' }).click()
  await page.locator('.runtime-page').waitFor()
  await page.getByRole('navigation').getByRole('button', { name: '端到端测试' }).click()
  await expect.poll(() => tree.evaluate((el) => el.scrollTop)).toBe(3200)
  await expect(page.locator('#case-steps')).toHaveValue(/测{20}$/)
  // Jump from a dirty draft to a row well outside the virtual window.
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox', { name: '全局搜索' })
  await search.fill('订单权限验证 ' + String(size - 1).padStart(5, '0'))
  await expect(page.getByRole('option')).toHaveCount(1)
  await search.press('Enter')
  await page.getByRole('button', { name: '放弃并切换' }).click()
  const target = page.locator('[data-case="id-' + (size - 1) + '"] .case-link')
  await expect(target).toHaveAttribute('aria-current', 'true')
  await expect(target).toBeInViewport()
  await expect(page.locator('#case-steps')).toHaveValue(new RegExp('查询订单编号 ' + (size - 1)))
  // A second jump opens the editor in narrow mode. Defer tree focus until
  // the user reopens the list and its actual scroll height is known.
  await page.setViewportSize({ width: 360, height: 480 })
  await page.keyboard.press('Control+k')
  const middle = size / 2
  await search.fill('订单权限验证 ' + String(middle).padStart(5, '0'))
  await expect(page.getByRole('option')).toHaveCount(1)
  await search.press('Enter')
  await expect(page.locator('#case-steps')).toHaveValue(new RegExp('查询订单编号 ' + middle))
  await expect(tree).toBeHidden()
  await page.getByRole('group', { name: '工作区分区' }).getByRole('button', { name: '用例' }).click()
  const selected = page.locator('[data-case="id-' + middle + '"] .case-link')
  await expect(selected).toBeInViewport()
  await expect(selected).toBeFocused()
}
const results = []
try {
  const samples = desktop ? await desktopSamples() : native ? await webViewSamples(url) : null
  for (const scenario of scenarios) {
    const runs = []
    for (let i = 0; i < rounds; i++) {
      let result
      if (native) {
        result = samples.shift()
      } else {
        const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: 'light' })
        if (!scenario.history) {
          // Seed before timing a fresh navigation. No workbench asset is preloaded.
          await page.route('**/__fixture', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
          await page.goto(url + '__fixture')
          await page.evaluate(prepareFixture, scenario)
          await page.unroute('**/__fixture')
        }
        await page.addInitScript(prepareFixture, { ...scenario, seed: false })
        await page.goto(url)
        result = await page.evaluate(measureFixture, scenario)
        assert.notEqual(result.longest, null, 'Long task API required on Chromium')
        if (i === 0 && !scenario.history) await exerciseTree(page, scenario.size)
        await page.close()
      }
      console.log(scenario.size, scenario.history ? 'history' : 'cases', i + 1, {
        ready: result.firstPaint,
        edit: p95(result.edits),
        filter: p95(result.filters),
        page: p95(result.pages),
        mounted: result.mounted,
        longest: result.longest,
      })
      runs.push(result)
    }
    const summary = {
      size: scenario.size,
      kind: scenario.history ? 'history' : 'cases',
      edit: p95(runs.flatMap((r) => r.edits)),
      filter: p95(runs.flatMap((r) => r.filters)),
      page: p95(runs.flatMap((r) => r.pages)),
      mounted: Math.max(...runs.map((r) => r.mounted)),
      longest: runs.some((r) => r.longest === null) ? null : Math.max(...runs.map((r) => r.longest)),
    }
    results.push({ summary, runs })
  }
  console.table(results.map((r) => r.summary))
  mkdirSync('build', { recursive: true })
  writeFileSync(
    'build/benchmark-' + (desktop ? 'desktop' : native ? 'webview' : 'chromium') + '.json',
    JSON.stringify(
      { browser: desktop ? 'MyGo WKWebView with portable service' : native ? 'System WKWebView' : browser.version(), results },
      null,
      2,
    ) + '\n',
  )
  for (const { summary: r, runs } of results) {
    if (r.kind === 'history') {
      assert.equal(r.mounted, 30)
      assert(
        runs.every((run) => run.pages.length === 34),
        'Missing history pages',
      )
      if (!desktop)
        assert(
          runs.every((run) => run.historyReads === 34 && run.detailReads === 34),
          'Expected one page and detail read per navigation',
        )
    } else {
      assert(
        r.edit <= 50 && r.filter <= 100 && r.mounted <= 100 && (r.longest === null || r.longest <= 100),
        'Performance budget missed for ' + r.size + ' cases',
      )
    }
  }
} finally {
  await browser?.close()
  await server?.close()
}
