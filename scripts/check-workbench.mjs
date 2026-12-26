// Run with node scripts/check-workbench.mjs. No real workspace, Keychain or network services.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { chromium, expect } from '@playwright/test'

const temp = mkdtempSync(join(tmpdir(), 'wb-ui-'))
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  cacheDir: join(temp, 'cache'),
  optimizeDeps: { exclude: ['mygo-runtime'] },
  plugins: [
    {
      name: 'desktop-fixture',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'mygo-runtime') return '\0fixture'
      },
      load(id) {
        if (id === '\0fixture')
          return 'export const isMyGo=()=>!!window.fakeCall;export const currentWindow={setTitle:async()=>{}};export const bind=(name)=>async(...args)=>window.fakeCall(name.split(".")[1],...args)'
      },
    },
  ],
})
const errors = []
const seed = {
  selected: 'env',
  providers: [],
  projects: [
    { id: 'p', name: '订单', parentID: '' },
    { id: 'q', name: '权限', parentID: '' },
  ],
  cases: [
    {
      id: 'a',
      projectID: 'p',
      name: '创建订单',
      url: 'https://dev.example.com/order%2Fdetail?id=123&id=4#form',
      mode: 'ai',
      steps: '选择一个商品',
      expected: '创建成功',
      yaml: '',
      script: '',
      egoScript: '',
    },
    {
      id: 'b',
      projectID: 'q',
      name: '登录验证',
      url: 'https://auth.example.com/',
      mode: 'script',
      steps: '',
      expected: '',
      script: 'await expect(page).toHaveTitle("Login")',
      egoScript: '',
      yaml: '',
    },
  ],
}
function mockDesktop(workspace) {
  const stamp = 1700000000000
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    id: 'run-' + i,
    started: stamp - i * 100000,
    browser: 'headless',
    headless: true,
    model: 'fixture',
    duration: 15000,
    workers: 1,
    environmentName: '测试环境',
    suiteName: '每日回归 ' + i,
    status: i ? 'passed' : 'failed',
    cases: workspace.cases.map((c, j) => ({
      ...c,
      status: j === 1 && !i ? 'failed' : 'passed',
      origin: new URL(c.url).origin,
      duration: 3000,
      version: 'case1',
      error: j === 1 && !i ? 'Expected 200, received 403' : '',
      screenshot: true,
      steps: [],
      video: !i && j === 1 ? 'webm' : '',
      videoStarted: stamp,
      failedStep: !i && j === 1 ? 2 : undefined,
    })),
  }))
  window.calls = []
  window.fakeCall = (method, p) => {
    window.calls.push([method, p])
    switch (method) {
      case 'Library':
        return workspace
      case 'Environment':
        return { ready: true, name: 'fixture' }
      case 'InitializeLimit':
        return
      case 'Board':
        return { active: [], revision: 1, limit: 4, used: 0, pending: 0, connections: 1 }
      case 'HistoryPage': {
        const rows = p.baselineFor ? entries.filter((r) => r.id !== p.baselineFor) : entries
        const offset =
          Math.floor(
            Math.max(
              p.offset,
              rows.findIndex((r) => r.id === p.anchor),
            ) / 30,
          ) * 30
        return { rows: rows.slice(offset, offset + 30), limit: 30, offset, total: rows.length }
      }
      case 'RecentResults':
        return { cases: [], suites: [entries[0]], latestID: entries[0].id }
      case 'RunDetail': {
        const r = structuredClone(entries.find((x) => x.id === p))
        r.cases[1].steps = [
          { at: stamp, status: 'passed', text: '打开页面' },
          { at: stamp + 8000, duration: 2000, status: r.cases[1].status, text: '核对状态码' },
          { at: stamp + 10500, status: 'passed', text: '保存截图' },
        ]
        return r
      }
      case 'Diagnose':
        return entries
          .find((r) => r.id === p)
          .cases.map((c, i) => ({
            caseId: c.id,
            name: c.name,
            status: c.status,
            change: i ? '新增失败' : '恢复通过',
            version: 'case1',
            previousId: 'run-99',
            lastPassedId: 'run-99',
            lastPassedAt: stamp - 9900000,
            duration: 3000,
            delta: 50,
            failure: i ? '断言' : '',
            advice: '检查预期',
          }))
      case 'Screenshot':
        return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
      case 'MediaURL':
        return location.origin + '/fixture.webm'
      case 'PreviewRun':
        return {
          cases: [
            {
              id: 'b',
              name: '登录验证',
              mode: 'script',
              url: 'https://test.example.com/path',
              source: 'https://dev.example.com',
              changed: true,
            },
          ],
          environment: '测试环境',
          previousModel: 'prior',
          model: 'fixture',
          workers: 1,
          browser: 'headless',
          unmapped: [],
          previewKey: 'key',
        }
      case 'Insights':
        return {
          rows: [
            {
              name: '创建订单',
              executions: 3,
              failed: 1,
              switches: 2,
              tokens: 300,
              metered: 2,
              duration: 4000,
              replans: 1,
              lastAt: stamp,
              runID: 'run-0',
              caseID: 'a',
            },
          ],
          total: 1,
          offset: 0,
          limit: 30,
          summary: { executions: 3, tokens: 300, metered: 2, duration: 4000, replans: 1 },
        }
      case 'SuggestRepair':
        return {
          case: workspace.cases[1],
          baseVersion: 'v',
          field: 'Playwright 脚本',
          browser: 'headless',
          advice: '请核对业务预期',
          earlier: 'await page.title()',
          changed: false,
        }
      case 'PreviewBackup':
        return {
          group: '备份恢复',
          projects: 1,
          cases: 3,
          steps: 2,
          suites: 1,
          environments: 2,
          missing: 1,
          settings: { workers: 2, video: 'all' },
          previewKey: 'k',
        }
      case 'VideoUsage':
        return { files: 1, eligible: 1, bytes: 2048, reclaimable: 2048 }
      default:
        throw Error('Unexpected call ' + method)
    }
  }
}
const browser = await chromium.launch({ headless: true })
try {
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  )
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const tab = (name) => page.getByRole('navigation', { name: '工作空间' }).getByRole('button', { name, exact: true }).click()
  const field = (name) => page.getByLabel(name, { exact: true })
  const dialog = page.getByRole('dialog')
  async function download(name, filename) {
    const [file] = await Promise.all([page.waitForEvent('download'), btn(name).click()])
    if (filename) assert.equal(file.suggestedFilename(), filename)
    return readFileSync(await file.path())
  }
  async function layout(name) {
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      )
    })
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'body, .work-area, main, .preset-dialog, .console-section, .selection-summary, .member-columns, .analysis-picker, .target-list, .case-file-actions, .case-file-row, .case-export-fields',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
    if (process.env.WB_UI_SHOTS) await page.screenshot({ path: join(process.env.WB_UI_SHOTS, name + '.png') })
    assert.deepEqual(overflow, [], name + ' horizontal overflow ' + JSON.stringify(overflow))
  }
  await page.addInitScript((w) => {
    if (!localStorage.getItem('midscene.preview.v1')) localStorage.setItem('midscene.preview.v1', JSON.stringify(w))
  }, seed)
  await page.goto(url)
  await field('选择创建订单').click()
  await field('选择登录验证').click()
  await field('搜索用例').fill('登录验证')
  await expect(page.getByText('隐藏 1', { exact: true })).toBeVisible()
  await btn('导出用例').click()
  await expect(btn('导出 2 条')).toBeEnabled()
  await btn('当前用例').click()
  await expect(btn('导出 1 条')).toBeEnabled()
  await btn('已勾选').click()
  await btn('CSV').click()
  await layout('case-export-light')
  const csv = await download('导出 2 条')
  assert.ok(csv.toString().startsWith('\uFEFF用例名称,目标网址,'))
  for (const row of seed.cases) assert.ok(csv.toString().includes(row.name))
  await page.getByRole('button', { name: /查看全部已选/ }).click()
  await expect(page.locator('.case-row')).toHaveCount(2)
  await btn('保存为套件').click()
  await field('套件名称').fill('每日冒烟')
  await btn('上移 登录验证').click()
  await expect(dialog.locator('.member-number').first().locator('..')).toContainText('登录验证')
  await layout('suite-light')
  await btn('保存套件').click()
  await tab('环境管理')
  await btn('新建环境').click()
  await field('环境名称').fill('联调')
  await field('原站点 1').fill('https://dev.example.com')
  await field('目标站点 1').fill('https://test.example.com:8443')
  await btn('保存环境').click()
  await tab('测试套件')
  await btn('编辑 每日冒烟').click()
  await field('默认环境').click()
  await page.getByRole('option', { name: '联调' }).click()
  await btn('保存套件').click()
  await page.reload()
  await tab('测试套件')
  await btn('运行套件').click()
  await expect(dialog).toContainText('https://test.example.com:8443/order%2Fdetail?id=123&id=4#form')
  await expect(dialog).toContainText('保留原址 · https://auth.example.com')
  await expect(btn('开始运行')).toBeDisabled()
  await layout('preview-light')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await btn('切换到深色').click()
  await page.setViewportSize({ width: 375, height: 740 })
  await btn('编辑 每日冒烟').click()
  await dialog.waitFor()
  await layout('suite-dark-narrow')
  await page.keyboard.press('Tab')
  assert(await dialog.evaluate((el) => el.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  await btn('运行套件').click()
  await expect(dialog.locator('.target-list')).toBeVisible()
  await layout('preview-dark-narrow')
  await page.keyboard.press('Escape')
  await tab('环境管理')
  await btn('编辑 联调').click()
  await dialog.waitFor()
  await layout('env-dark-narrow')
  await page.keyboard.press('Escape')
  console.log('PASS cross-project membership, filtering, ordering, preview URL, narrow/dark and keyboard')
  await tab('端到端测试')
  await btn('测试数据').click()
  await field('选择测试数据').setInputFiles({
    name: 'data.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('keyword,qty\n"apple,red",1\nlemon,2'),
  })
  await expect(dialog).toContainText('共 2 行')
  await btn('应用到编辑区').click()
  await btn('公共步骤').click()
  await btn('新建公共步骤').click()
  await field('步骤名称').fill('导航')
  await field('操作内容，每行一步').fill('查询 {{data.keyword}}')
  await btn('保存公共步骤').click()
  await btn('插入引用').click()
  await expect(page.getByRole('textbox', { name: /操作步骤/ })).toHaveValue(/step:/)
  await btn('保存').click()
  await expect(page.getByRole('status').last()).toContainText('用例已保存')
  await btn('版本记录').click()
  await expect(dialog).toContainText('历史版本')
  await layout('versions-narrow')
  await btn('恢复到编辑区').click()
  await btn('恢复内容').click()
  await expect(page.getByRole('textbox', { name: /操作步骤/ })).toHaveValue('选择一个商品')
  await btn('可视化步骤').click()
  await btn('等待毫秒').click()
  await btn('上移第 3 步').click()
  await expect(field('第 2 步等待毫秒')).toHaveValue('1000')
  await field('第 2 步等待毫秒').fill('250')
  await layout('flow-narrow')
  await btn('应用到编辑区').click()
  await btn('确认应用').click()
  await expect(page.locator('.cm-content')).toContainText('sleep: 250')
  console.log('PASS CSV, shared steps, version diff and draft restore')
  await page.getByText('Playwright 脚本', { exact: true }).first().click()
  await expect(btn('联合验证')).toHaveCount(0)
  await expect(page.locator('.work-area')).not.toContainText('接口')
  await tab('接口测试')
  await btn('联合验证').click()
  await expect(btn('追加到脚本')).toBeDisabled()
  await field('点击元素的选择器').fill('#search')
  await field('请求路径').fill('/orders')
  await field('JSON 字段').fill('data.list[0].title')
  await field('结果元素的选择器').fill('#output')
  await expect(dialog.getByRole('textbox', { name: '脚本预览', exact: true })).toHaveValue(/waitForResponse/)
  await layout('response-narrow')
  await btn('追加到脚本').click()
  await expect(page.locator('.cm-content')).toContainText('验证页面显示结果')
  console.log('PASS combined UI/response assertion editor')
  await btn('导出用例').click()
  await expect(dialog).toContainText('当前编辑尚未保存')
  await btn('全部用例').click()
  const json = JSON.parse(await download('导出 2 条'))
  assert.equal(json.cases[0].mode, 'ai')
  assert.equal(json.sharedSteps.length, 1)
  await btn('导入用例').click()
  const input = field('选择用例文件')
  const template = await download('下载 CSV 模板', 'Midscene-cases-template.csv')
  assert.ok(template.toString().includes('查看首页'))
  await input.setInputFiles({ name: 'cases.csv', mimeType: 'text/csv', buffer: Buffer.from('name,url\ninvalid') })
  await expect(dialog).toContainText('列数与表头不一致')
  await expect(btn('确认导入')).toBeDisabled()
  const cases = Array.from({ length: 61 }, (_, i) => {
    const row = json.cases[i % 2]
    return { ...row, id: String(i), name: row.name + ' ' + (i + 1) }
  })
  await input.setInputFiles({
    name: 'many.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...json, cases })),
  })
  await btn('清空已选').click()
  await btn('用例预览下一页').click()
  await field('导入 登录验证 32').click()
  await field('筛选导入用例').fill('订单 DEV.example.com')
  await expect(dialog).toContainText('隐藏 1')
  await field('全选匹配用例').click()
  await expect(btn('确认导入 32 条')).toBeEnabled()
  await btn('用例预览下一页').click()
  await expect(field('导入 创建订单 61')).toBeChecked()
  await layout('case-filter-dark-narrow')
  await input.setInputFiles({ name: 'cases.csv', mimeType: 'text/csv', buffer: csv })
  await expect(btn('确认导入 2 条')).toBeEnabled()
  await field('全选导入用例').click()
  await expect(btn('确认导入 0 条')).toBeDisabled()
  await field('导入 登录验证').click()
  await layout('case-import-dark-narrow')
  await page.keyboard.press('Tab')
  assert(await dialog.evaluate((el) => el.contains(document.activeElement)))
  await btn('确认导入 1 条').click()
  await expect(page.getByText(/已保留当前编辑/)).toBeVisible()
  await expect(page.locator('.cm-content')).toContainText('验证页面显示结果')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('midscene.preview.v1')))
  assert.equal(saved.cases.length, 3)
  assert.equal(saved.cases[2].script, seed.cases[1].script)
  assert.notEqual(saved.cases[2].id, seed.cases[1].id)
  assert.notEqual(saved.cases[2].projectID, seed.cases[1].projectID)
  assert.equal(saved.projects.length, 4)
  console.log('PASS filtered CSV export, saved JSON content, retry, selective import and draft preservation')
  await tab('测试套件')
  await btn('复制 每日冒烟').click()
  await expect(field('套件名称')).toHaveValue('每日冒烟 副本')
  await btn('保存套件').click()
  await btn('编辑 每日冒烟 副本').click()
  await field('套件名称').fill('权限回归')
  await btn('保存套件').click()
  await expect(btn('运行套件')).toHaveCount(2)
  await tab('端到端测试')
  await btn('删除用例').click()
  const warning = page.getByRole('alertdialog')
  await expect(warning).toContainText('「每日冒烟」、「权限回归」共 2 个套件')
  await page.keyboard.press('Escape')
  await expect(warning).toHaveCount(0)
  await expect(page.locator('[data-case="a"]')).toHaveCount(1)
  await btn('删除用例').click()
  await btn('确认移除').click()
  await expect(page.locator('[data-case="a"]')).toHaveCount(0)
  await tab('测试套件')
  await expect(btn('处理 1 条失效用例')).toHaveCount(2)
  await expect(btn('运行套件')).toHaveCount(0)
  await btn('处理 1 条失效用例').first().click()
  await expect(btn('保存套件')).toBeDisabled()
  await btn('移除 a').click()
  await expect(dialog).toContainText('登录验证')
  await btn('保存套件').click()
  await expect(btn('处理 1 条失效用例')).toHaveCount(1)
  await expect(btn('运行套件')).toHaveCount(1)
  console.log('PASS copied and renamed suites, deletion warning, invalid members and explicit removal')
  await tab('接口测试')
  await btn('独立接口').click()
  await expect(btn('导出用例')).toBeDisabled()
  await btn('导入用例').click()
  const apiTemplate = await download('下载 CSV 模板', 'Midscene-api-template.csv')
  await input.setInputFiles({ name: 'api.csv', mimeType: 'text/csv', buffer: apiTemplate })
  await expect(field('导入 检查首页响应')).toBeChecked()
  await btn('确认导入 1 条').click()
  await expect(field('用例名称')).toHaveValue('检查首页响应')
  await btn('导入用例').click()
  const mixed = [
    { name: '页面检查', url: 'https://example.invalid/', steps: '检查页面', expected: '成功' },
    { name: '接口检查', url: 'https://example.invalid/', mode: 'api', api: { method: 'GET' } },
  ]
  await input.setInputFiles({ name: 'mixed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mixed)) })
  await btn('确认导入 2 条').click()
  await expect(field('用例名称')).toHaveValue('接口检查')
  await expect(page.getByText(/网页 1 条，接口 1 条/)).toBeVisible()
  await btn('导出用例').click()
  await btn('全部用例').click()
  const apiFile = JSON.parse(await download('导出 2 条'))
  assert.deepEqual(
    apiFile.cases.map((row) => row.mode),
    ['api', 'api'],
  )
  await tab('端到端测试')
  await expect(field('选择页面检查')).toHaveCount(1)
  await expect(field('选择接口检查')).toHaveCount(0)
  console.log('PASS web and API file separation, API CSV template and mixed JSON imports')
  await page.addInitScript(mockDesktop, seed)
  await page.reload()
  await tab('运行历史')
  await expect(page.locator('.history-entry')).toHaveCount(30)
  await btn('批次下一页').click()
  await expect(page.locator('.history-entry').first()).toContainText('每日回归 30')
  await tab('任务中心')
  await expect(page.locator('.history-entry')).toHaveCount(30)
  await tab('测试分析')
  await expect(page.locator('.finding-row').first()).toContainText('登录验证')
  await layout('diagnosis-dark-narrow')
  await page.getByRole('button', { name: /新增失败 1/ }).click()
  await expect(page.locator('.finding-row')).toHaveCount(1)
  await btn('定位步骤').click()
  await expect(page.locator('.search-target[open] .search-step').first()).toContainText('核对状态码')
  await tab('测试分析')
  await page
    .getByRole('button', { name: /最近通过 ·/ })
    .first()
    .click()
  await expect(page.locator('.history-entry.active')).toContainText('每日回归 99')
  await expect(page.locator('.search-target[open] summary')).toContainText('登录验证')
  await page.setViewportSize({ width: 1280, height: 800 })
  await btn('切换到浅色').click()
  await tab('测试分析')
  await btn('截图对照').first().waitFor()
  await layout('diagnosis-light')
  await btn('截图对照').first().click()
  await expect(dialog.locator('img')).toHaveCount(2)
  await btn('标记差异').click()
  await expect(dialog).toContainText('差异像素 0 / 1')
  await page.keyboard.press('Escape')
  await btn('修复建议').click()
  await expect(dialog).toContainText('核对业务预期')
  await expect(btn('提交审核')).toBeEnabled()
  await btn('载入当前内容').click()
  await expect(btn('提交审核')).toBeDisabled()
  await page.keyboard.press('Escape')
  await btn('重跑').click()
  await expect(dialog).toContainText('模型已变化')
  await expect(dialog).toContainText('用例版本已变化')
  await page.keyboard.press('Escape')
  if (process.env.WB_UI_VIDEO === '1') {
    const file = join(temp, 'video.webm')
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=15', '-c:v', 'libvpx', file])
    await page.route('**/fixture.webm*', (route) => route.fulfill({ body: readFileSync(file), contentType: 'video/webm' }))
    await btn('失败录屏').click()
    await page.waitForFunction(() => document.querySelector('video')?.currentTime >= 6.95)
    const time = await page.locator('video').evaluate((video) => video.currentTime)
    assert(time < 8.5, 'seeked too late: ' + time)
    await page.keyboard.press('Escape')
    console.log('PASS video seeks to failure minus 3s', time)
  }
  await tab('测试分析')
  await page.getByText('稳定性', { exact: true }).click()
  await expect(page.locator('.insight-table')).toContainText('33.3%')
  await page.getByText('AI 用量', { exact: true }).click()
  await expect(page.locator('.insight-table')).toContainText('已记录 2/3')
  await tab('运行设置')
  await btn('清理录屏').click()
  await expect(page.getByRole('alertdialog')).toContainText('无法撤销')
  await page.keyboard.press('Escape')
  await field('选择测试资产备份').setInputFiles({ name: 'assets.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await expect(dialog).toContainText('失效引用')
  await expect(btn('恢复副本')).toBeDisabled()
  await page.keyboard.press('Escape')
  await tab('运行历史')
  await btn('导出报告').click()
  await expect(dialog).toContainText('脱敏测试摘要')
  await field('报告格式').click()
  await page.getByRole('option', { name: /JUnit/ }).click()
  await expect(dialog).toContainText('业务数据')
  await page.keyboard.press('Escape')
  assert(
    !(await page.evaluate(() =>
      window.calls.some(([name]) => ['History', 'CleanVideos', 'RestoreAssets', 'ExportReport'].includes(name)),
    )),
  )
  console.log('PASS 1000 batches, cross-page evidence, comparison, retry preview and cleanup cancel')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
  rmSync(temp, { recursive: true, force: true })
}
