// Production UI checks. Every native call and every HTTP response stays local.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { preview } from 'vite'
import { checkAppearance, checkReplayTheme } from './check-theme.mjs'
import { mockDesktop, seed, serveRecording } from './workbench-fixture.mjs'

// Cross-check the manifest against actual cold navigations. A new dynamic
// import triggered from an effect would otherwise bypass the entry budget.
async function checkStartup(page, key) {
  const files = JSON.parse(readFileSync('build/web-budget.json', 'utf8')).files
  const expected = files.filter((file) => file[key]).map(({ name, bytes }) => [name, bytes])
  const actual = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return performance
      .getEntriesByType('resource')
      .filter(({ name }) => /\.(js|css)$/.test(name))
      .map(({ name, decodedBodySize }) => [new URL(name).pathname.split('/').at(-1), decodedBodySize])
  })
  assert.deepEqual(
    actual.sort(),
    expected.sort(),
    'Unexpected ' + key + ' startup assets. Run pnpm build:web to update the report.',
  )
  console.log(
    'PASS ' + key + ' startup assets',
    ...['js', 'css'].map((ext) => {
      const bytes = actual.reduce((n, [name, size]) => n + (name.endsWith('.' + ext) ? size : 0), 0)
      return ext + ' ' + (bytes / 1024).toFixed(2) + ' KiB'
    }),
  )
}

function bridge() {
  const call = window.fakeCall
  const result = call('RunDetail', 'run-0')
  const stamp = result.started
  result.workers = 2
  result.report = true
  result.replay = true
  result.cases[0].steps = [{ at: stamp - 500, order: 1, status: 'passed', text: '创建订单', duration: 120 }]
  result.cases[1].steps.forEach((s, i) => {
    s.order = i + 2
  })
  result.cases[1].steps[1].error = result.cases[1].error
  result.cases[1].failureKind = '断言'
  result.cases[1].capture = {
    count: 2,
    version: '1',
    truncated: false,
    calls: [
      { step: 1, method: 'GET', at: stamp + 60, path: '/login', query: [], status: 200, elapsed: 35 },
      { step: 2, method: 'POST', at: stamp + 8100, path: '/orders/{param1}', query: ['page'], status: 403, elapsed: 121 },
    ],
  }
  const windows = /Windows NT/i.test(navigator.userAgent)
  const components = [
    ['node', 'Node.js', '24.2.0', 'ready', false],
    ['npm', 'npm', '11.2.0', 'ready', false],
    ['playwright', 'Playwright', '1.66.1', 'ready', true],
    ['base', 'YAML 基础组件', '4.3.3-17.4.2', 'ready', true],
    ['midscene', 'Midscene', '1.21.2', 'ready', true],
    ['chromium', 'Chromium', '', 'missing', true],
    ['chromium-headless-shell', 'Chromium Headless Shell', '161', 'ready', true],
    ['ffmpeg', 'Playwright FFmpeg', '', 'ready', true],
    ['chrome', 'Google Chrome', '', 'missing', false],
    ...(windows ? [['msedge', 'Microsoft Edge', '159', 'ready', false]] : []),
    ['system-ffmpeg', '系统 FFmpeg', '', 'missing', false],
    ['ego', 'ego lite', '', 'missing', false],
  ].map(([id, name, version, status, installable]) => ({
    id,
    name,
    version,
    status,
    installable,
    size: status === 'ready' ? 5242880 : 0,
    message: id === 'chromium' ? '可视化执行与录制' : '',
    path:
      status !== 'ready'
        ? ''
        : windows
          ? 'C:\\Users\\测试 用户\\AppData\\Roaming\\Midscene Workbench\\runtime\\' + id
          : '/tmp/fixture/Library/Application Support/Midscene Workbench/runtime/' + id,
  }))
  window.progress = {}
  window.testRun = result
  window.testBoard = { ...call('Board'), active: [] }
  window.testVersion = 1
  window.mygo = {
    window: { setTitle: () => {} },
    callWith: async (name, args) => {
      const method = name.split('.').at(-1)
      const [id] = args
      const info = {
        components: window.noNode
          ? components.map((c) => ({ ...c, status: 'missing', path: '', version: '', size: 0 }))
          : components,
        external: true,
        manual: false,
        install: window.progress,
      }
      if (
        [
          'BoardChanges',
          'RuntimeStatus',
          'CheckRuntime',
          'InstallRuntime',
          'CancelRuntimeInstall',
          'RuntimeInstallStatus',
          'RecentResults',
          'RunDetail',
        ].includes(method)
      )
        window.calls.push([method, id])
      switch (method) {
        case 'GeneratedScript':
          if (id !== result.id || args[1] !== 0) throw Error('草稿用例索引错误')
          if (!window.firstDraftRead) {
            window.firstDraftRead = true
            return ''
          }
          return 'await page.evaluate(() => window.scrollTo(0, 680))\nawait expect(page.getByText("已完成")).toBeVisible()'
        case 'MediaURL':
          return args[1] === 'replay' ? location.origin + '/fixture/replay/' + args[2] : call(method, ...args)
        case 'BoardChanges':
          return id === String(window.testVersion)
            ? { version: id }
            : { version: String(window.testVersion), board: structuredClone(window.testBoard) }
        case 'RecentResults':
          return {
            cases: result.cases.map((item) => ({ case: item, runID: result.id })),
            suites: [],
            latestID: result.id,
            latestWebID: result.id,
          }
        case 'RunDetail':
          if (id === 'long-log') {
            await new Promise((resolve) => setTimeout(resolve, 200))
            return structuredClone(window.finishedRun)
          }
          return id === result.id ? structuredClone(result) : call(method, id)
        case 'Diagnose':
          if (id === 'long-log') return []
          return call(method, id)
        case 'RuntimeStatus':
        case 'CheckRuntime':
          return structuredClone(info)
        case 'SaveCase':
          if (window.delaySave) {
            const item = { ...id, id: id.id || 'newly-saved' }
            const workspace = call('Library')
            await new Promise((resolve) => {
              window.finishSave = resolve
            })
            window.finishSave = undefined
            workspace.cases = [item, ...workspace.cases.filter((row) => row.id !== item.id)]
            return structuredClone(item)
          }
          throw Error('[RUNTIME_MISSING] 请前往「运行环境」安装或修复 Node.js 24+ 和 npm')
        case 'Audit':
          return []
        case 'Setup':
          return { cli: "& 'C:\\测试 程序\\Test.exe' agent doctor --json | Out-Host", codex: 'codex mcp add midscene' }
        case 'Search':
          return { hits: [], total: 0, offset: 0, limit: 30 }
        case 'OpenNodeDownload':
          window.openedNodePage = true
          return
        case 'InstallRuntime':
          window.progress = {
            id: String(Date.now()),
            component: id,
            stage: '1/1 · Chromium',
            status: 'running',
            progress: 34,
            error: '',
          }
          return structuredClone(window.progress)
        case 'CancelRuntimeInstall':
          window.progress.status = 'canceled'
          window.progress.stage = '已取消'
          return
        case 'RuntimeInstallStatus':
          if (window.progress.status === 'done') components.find((c) => c.id === 'chromium').status = 'ready'
          return structuredClone(window.progress)
        default:
          return call(method, ...args)
      }
    },
  }
}
const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 0, strictPort: false, open: false } })
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch()
const errors = []
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  )
  await page.goto(url)
  await page.locator('#case-steps').waitFor()
  await checkStartup(page, 'initial')
  await checkAppearance(page)
  await page.addInitScript({
    content: 'if (window === top) {(' + mockDesktop.toString() + ')(' + JSON.stringify(seed) + ');(' + bridge.toString() + ')()}',
  })
  await page.goto(url)
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const rail = page.getByRole('navigation', { name: '工作空间' })
  const tab = (name) => btn(name, rail).click()
  const pane = (name) => btn(name, page.getByRole('group', { name: '工作区分区' })).click()
  const inspector = page.locator('.inspector')
  const panel = page.locator('.execution-panel')
  const active = panel.locator('.timeline-row[aria-current]')
  const dialog = page.getByRole('dialog')
  const shot = async (name) => {
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    if (process.env.WB_UI_SHOTS) await page.screenshot({ path: join(process.env.WB_UI_SHOTS, name + '.png') })
    const over = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'body,.work-area,.test-toolbar,.test-toolbar .tools,.e2e-workspace,.project-list,.panel-heading,.case-form,.runtime-page,.runtime-items,.inspector,.execution-panel,.execution-head,.inspection-tabs,.pane-switch,.playback-bar',
        ),
      )
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
    assert.deepEqual(over, [], name + ' ' + JSON.stringify(over))
  }
  await expect(inspector).toContainText('第 2 步 · 断言失败')
  await expect(inspector).toContainText('403')
  await expect(active).toContainText('核对状态码')
  await expect(page.locator('.workspace-status')).toContainText('已完成 2/2')
  await checkStartup(page, 'history')
  assert(!(await page.evaluate(() => window.calls.some(([m]) => m === 'InstallRuntime' || m === 'HistoryPage'))))
  await shot('e2e-failure')
  await btn('只看失败').click()
  await expect(panel.locator('.timeline-row')).toHaveCount(1)
  await btn('清空筛选').click()
  await btn('请求摘要').click()
  await panel.locator('.timeline-row').filter({ hasText: '/orders/{param1}' }).click()
  await expect(inspector).toContainText('查询参数名 · page')
  await expect(inspector).toContainText('已固定')
  await btn('执行步骤').click()
  await panel.locator('.timeline-row').filter({ hasText: '打开页面' }).click()
  await expect(inspector).toContainText('/login')
  await expect(inspector).not.toContainText('/orders/')
  await btn('取消固定').click()
  await expect(active).toContainText('核对状态码')
  await btn('截图', inspector).click()
  await expect(inspector.getByText('用例结束截图', { exact: true })).toBeVisible()
  await expect(inspector.locator('img')).toHaveCount(1)
  await btn('截图对照', inspector).click()
  await expect(dialog.locator('img')).toHaveCount(2)
  await btn('标记差异').click()
  await expect(dialog).toContainText('差异像素 0 / 1')
  await page.keyboard.press('Escape')
  await btn('历史', inspector).click()
  await inspector.getByText(/上次通过 ·/).click()
  await expect(dialog).toContainText('每日回归 99')
  await page.keyboard.press('Escape')
  await btn('详情', inspector).click()
  await btn('修复建议', inspector).click()
  await expect(dialog).toContainText('核对业务预期')
  await page.keyboard.press('Escape')
  await btn('单条重跑').click()
  await expect(dialog).toContainText('登录验证')
  assert.deepEqual(await page.evaluate(() => window.calls.findLast(([m]) => m === 'PreviewRun')[1]), {
    retryID: 'run-0',
    caseIDs: ['b'],
  })
  await page.keyboard.press('Escape')
  console.log('PASS first failure, pinned HTTP summary, screenshot worker, history, repair and single-case retry')
  await checkReplayTheme(page)
  if (process.env.WB_UI_VIDEO === '1') {
    const video = execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=160x90:r=10:d=15',
      '-c:v',
      'libvpx',
      '-f',
      'webm',
      'pipe:1',
    ])
    await serveRecording(page, video)
    await btn('运行报告').click()
    await btn('测试报告', panel).click()
    await btn('连续录屏', dialog.locator('.report-tabs')).click()
    const recording = dialog.locator('video')
    await btn('暂停录屏', dialog).click()
    await dialog.getByLabel('播放速度').selectOption('1.5')
    await dialog.getByLabel('跳转到步骤').selectOption('2')
    await expect.poll(() => recording.evaluate((el) => el.currentTime)).toBeCloseTo(10.5, 1)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(dialog).toHaveCSS('color-scheme', 'dark')
    await expect(recording).toHaveJSProperty('paused', true)
    await expect(recording).toHaveJSProperty('playbackRate', 1.5)
    await expect.poll(() => recording.evaluate((el) => el.currentTime)).toBeCloseTo(10.5, 1)
    await page.keyboard.press('Escape')
    await page.emulateMedia({ colorScheme: 'light' })
    await btn('执行步骤').click()
    await btn('录屏', inspector).click()
    const player = inspector.locator('video')
    const time = () => player.evaluate((el) => el.currentTime)
    const slider = inspector.getByRole('slider', { name: '录屏进度' })
    await expect.poll(time).toBeCloseTo(8, 1)
    await expect(player).toHaveJSProperty('controls', false)
    await expect(slider).toBeEnabled()
    const verifyBar = async () => {
      const frame = await player.boundingBox()
      const bar = await inspector.getByRole('group', { name: '录屏播放控制' }).boundingBox()
      assert(frame && bar && bar.y >= frame.y + frame.height - 1 && bar.height <= 32, 'toolbar must stay below the picture')
      assert((await slider.boundingBox()).width >= 48, 'usable seek area')
    }
    await verifyBar()
    await shot('recording-light')
    await slider.press('ArrowRight')
    await expect.poll(time).toBeCloseTo(9, 1)
    await btn('播放录屏', inspector).click()
    await expect.poll(time).toBeGreaterThan(9.05)
    await player.click()
    await expect(btn('播放录屏', inspector)).toBeVisible()
    const track = await slider.boundingBox()
    const midline = track.y + track.height / 2
    await page.mouse.move(track.x + track.width * 0.75, midline)
    await page.mouse.down()
    await page.mouse.move(track.x + track.width * 0.25, midline, { steps: 5 })
    await page.mouse.up()
    await expect.poll(time).toBeLessThan(5)
    await expect.poll(time).toBeGreaterThan(1)
    const divider = page.getByRole('separator', { name: '运行检查器宽度' })
    for (let i = 0; i < 6; i++) await divider.press('ArrowRight')
    const pausedAt = await time()
    await btn('切换到深色').click()
    await expect(player).toHaveJSProperty('paused', true)
    assert.equal(await time(), pausedAt)
    await verifyBar()
    await shot('recording-dark-min')
    await btn('切换到浅色').click()
    await divider.dblclick()
    await btn('全屏播放', inspector).click()
    await expect(page.locator('.recording-player:fullscreen')).toBeVisible()
    await btn('退出全屏', inspector).click()
    await expect(page.locator('.recording-player:fullscreen')).toHaveCount(0)
    await panel.locator('.timeline-row').last().click()
    await expect.poll(time).toBeCloseTo(10.5, 1)
    await btn('取消固定').click()
    await btn('详情', inspector).click()
    console.log('PASS compact playback, keyboard, fullscreen and exact step-to-video seeking')
  }
  await btn('暂停跟随').click()
  await btn('自动跟随').click()
  await btn('展开执行面板').click()
  await expect(inspector).not.toBeVisible()
  await btn('还原执行面板').click()
  await btn('收起执行面板').click()
  await expect(panel.locator('.timeline-row')).toHaveCount(0)
  await btn('打开执行面板').click()
  await expect(active).toContainText('核对状态码')
  await btn('日志').click()
  await expect(active).toContainText('403')
  await btn('运行报告').click()
  await btn('测试报告', panel).click()
  await expect(dialog).toContainText('每日回归 0')
  await btn('从回放恢复脚本', dialog).click()
  await expect(dialog).toContainText('未找到可转换的操作记录')
  await btn('重新读取', dialog).click()
  await expect(dialog.locator('.cm-content')).toContainText('scrollTo(0, 680)')
  await expect(dialog.locator('.cm-content')).toContainText('toBeVisible')
  await expect(btn('复制脚本', dialog)).toBeEnabled()
  await page.keyboard.press('Escape')
  await btn('执行步骤').click()
  const tree = page.locator('.project-tree')
  await page.getByLabel('筛选运行状态').selectOption('failed')
  await expect(tree.locator('.case-row')).toHaveCount(1)
  await expect(tree).toContainText('登录验证')
  await page.getByLabel('筛选运行状态').selectOption('')
  await page.getByLabel('筛选用例类型').selectOption('ai')
  await expect(tree.locator('.case-row')).toHaveCount(1)
  await tree.locator('.case-link').click()
  await expect(inspector.locator('.inspector-case')).toContainText('创建订单')
  await page.getByLabel('筛选用例类型').selectOption('')
  await tree.locator('[data-case="b"] .case-link').click()
  await expect(inspector).toContainText('核对状态码')
  await btn('运行用例 登录验证').click()
  await expect(dialog).toContainText('登录验证')
  assert.deepEqual(await page.evaluate(() => window.calls.findLast(([m]) => m === 'PreviewRun')[1].caseIDs), ['b'])
  await page.keyboard.press('Escape')
  await btn('运行项目组订单').click()
  await expect(dialog).toBeVisible()
  assert.deepEqual(await page.evaluate(() => window.calls.findLast(([m]) => m === 'PreviewRun')[1].caseIDs), ['a'])
  await page.keyboard.press('Escape')
  await btn('折叠侧栏').click()
  await expect(btn('展开侧栏')).toBeVisible()
  await btn('展开侧栏').click()
  const divider = page.getByRole('separator', { name: '用例列表宽度' })
  await divider.focus()
  await page.keyboard.press('ArrowRight')
  await expect(divider).toHaveAttribute('aria-valuenow', '280')
  await page.keyboard.press('ArrowLeft')
  await btn('专注编辑').click()
  await expect(tree).toBeHidden()
  await expect(panel).toBeHidden()
  await page.keyboard.press('Control+f')
  await expect(page.getByLabel('搜索用例')).toBeFocused()
  console.log('PASS run actions, filters, navigation, resizing, focus and keyboard')
  for (const width of [360, 768, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: width === 360 ? 480 : 820 })
    for (const theme of ['light', 'dark']) {
      if ((await page.locator('html').evaluate((el) => el.classList.contains('dark'))) !== (theme === 'dark'))
        await btn(theme === 'dark' ? '切换到深色' : '切换到浅色').click()
      const key = width + '-' + theme
      if (width <= 700) {
        await pane('用例')
        await expect(tree).toBeVisible()
        await shot(key + '-cases')
        await pane('执行')
        await expect(active).toBeVisible()
        await shot(key + '-results')
        await active.click()
        await expect(inspector).toBeVisible()
      } else if (width <= 1080) {
        await pane('检查器')
      }
      await expect(inspector).toBeVisible()
      await shot(key + '-inspector')
      if (width <= 1080) await pane('编辑')
      await expect(page.locator('.editor-panel')).toBeVisible()
      await shot(key + '-editor')
    }
  }
  console.log('PASS light and dark responsive matrix from 360 × 480 to 1920 px')
  await page.setViewportSize({ width: 1280, height: 820 })
  await btn('切换到浅色').click()
  await tab('运行环境')
  await expect(btn('安装 Chromium')).toBeEnabled()
  await shot('runtime-light')
  await expect(page.locator('.runtime-summary')).toContainText('标准组件 7 / 8 就绪')
  const details = btn('Playwright 详情')
  await expect(btn('修复 Playwright')).toHaveCount(0)
  await details.focus()
  await page.keyboard.press('Enter')
  await expect(details).toHaveAttribute('aria-expanded', 'true')
  await expect(btn('修复 Playwright')).toBeEnabled()
  await expect(page.locator('#runtime-playwright')).toContainText(/Midscene Workbench[\\/]runtime[\\/]playwright/)
  await btn('切换到深色').click()
  await page.setViewportSize({ width: 360, height: 480 })
  await shot('runtime-details-dark')
  await page.setViewportSize({ width: 1280, height: 820 })
  await btn('切换到浅色').click()
  await btn('仅看待处理').click()
  await expect(page.locator('.runtime-row')).toHaveCount(1)
  await expect(page.locator('.runtime-row')).toContainText('Chromium')
  await btn('仅看待处理').click()
  await btn('安装 Chromium').click()
  await expect(page.getByLabel('组件安装进度')).toHaveAttribute('value', '34')
  await expect(btn('安装缺失组件')).toBeDisabled()
  await tab('端到端测试')
  await page.evaluate(() => {
    window.progress.progress = 67
  })
  await expect(page.locator('.runtime-indicator')).toContainText('待安装 1 项')
  await tab('运行环境')
  await expect(page.getByLabel('组件安装进度')).toHaveAttribute('value', '67')
  await btn('取消安装').click()
  await expect(btn('重试')).toBeEnabled()
  await btn('重试').click()
  await expect(btn('取消安装')).toBeVisible()
  await page.evaluate(() => {
    window.progress.status = 'failed'
    window.progress.stage = 'Chromium 安装失败'
    window.progress.error = '网络中断'
  })
  await expect(page.locator('.install-progress')).toContainText('网络中断')
  await expect(page.locator('.runtime-row[data-state=failed]')).toContainText('Chromium')
  await shot('runtime-failed')
  await btn('重试').click()
  await expect(btn('取消安装')).toBeVisible()
  await page.setViewportSize({ width: 360, height: 480 })
  await shot('runtime-narrow')
  await tab('端到端测试')
  await page.evaluate(() => {
    window.progress.status = 'done'
    window.progress.stage = '已安装并验证'
  })
  await expect(page.locator('.runtime-indicator')).toContainText('环境就绪')
  await tab('运行环境')
  await expect(page.locator('.install-progress')).toContainText('已安装并验证')
  await expect(page.locator('.runtime-summary')).toContainText('标准组件已就绪')
  await btn('关闭安装提示').click()
  await expect(page.locator('.install-progress')).toHaveCount(0)
  await expect(btn('安装 Chromium')).toHaveCount(0)
  await expect(btn('本地自检')).toBeEnabled()
  await btn('本地自检').click()
  await expect(page.locator('.runtime-page')).toContainText('本地自检已完成')
  console.log('PASS opt-in installation, background progress, cancel, error, retry and refreshed status')
  await page.setViewportSize({ width: 1280, height: 820 })
  await tab('端到端测试')
  await page.evaluate(() => {
    const run = structuredClone(window.testRun)
    const row = run.cases[1]
    const steps = Array.from({ length: 5000 }, (_, i) => ({
      at: run.started + i,
      order: i + 2,
      status: i === 4999 ? 'running' : 'passed',
      text: '校验行 ' + (i + 1),
    }))
    run.id = 'long-log'
    run.status = 'running'
    run.cases = [
      { ...run.cases[0], id: 'b_r1', baseID: 'b', name: '登录验证 · 数据一' },
      { ...row, steps, status: 'running', id: 'b_r2', baseID: 'b', name: '登录验证 · 数据二', failedStep: 0, error: '' },
    ]
    window.testBoard.active = [run]
    window.testVersion++
  })
  await expect(rail.locator('.nav-count')).toHaveText('1')
  // A new task must leave the currently inspected evidence intact.
  await expect(inspector).toContainText('核对状态码')
  await tree.locator('[data-case="b"] .case-link').click()
  await expect(inspector).toContainText('数据二')
  await expect(active).toContainText('校验行 5000')
  assert((await panel.locator('.timeline-row').count()) < 100)
  // Toolbar sizing must stay independent of lazy-loaded settings and report styles.
  for (const width of [360, 768]) {
    await page.setViewportSize({ width, height: width === 360 ? 480 : 820 })
    for (const control of [btn('停止运行'), page.locator('.test-toolbar .run-button')]) {
      await expect(control).toBeInViewport({ ratio: 1 })
      await control.click({ trial: true })
    }
    await shot(width + '-active')
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect(active).toContainText('校验行 5000')
  await btn('暂停跟随').click()
  const viewport = panel.locator('.step-viewport')
  await viewport.evaluate((el) => {
    el.scrollTop = 3200
  })
  await panel.locator('[data-position="100"]').click()
  await expect(inspector).toContainText('校验行 100')
  await btn('收起执行面板').click()
  await btn('打开执行面板').click()
  await expect(active).toContainText('校验行 100')
  await page.setViewportSize({ width: 360, height: 480 })
  await expect(panel).toBeHidden()
  await pane('执行')
  await expect(active).toContainText('校验行 100')
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(3200)
  await page.evaluate(() => {
    const run = window.testBoard.active[0],
      row = run.cases[1]
    row.steps.at(-1).status = 'failed'
    row.steps.at(-1).error = '数据不一致'
    row.failedStep = 5000
    row.status = 'failed'
    row.error = '数据不一致'
    window.testVersion++
  })
  await expect(page.locator('.workspace-status')).toContainText('失败 1')
  await expect(inspector).toContainText('已固定')
  await expect(active).toContainText('校验行 100')
  await page.evaluate(() => {
    window.finishedRun = { ...window.testBoard.active[0], status: 'failed' }
    window.testBoard.active = []
    window.testBoard.revision++
    window.testVersion++
  })
  await expect(btn('停止运行')).toHaveCount(0)
  await expect(active).toContainText('校验行 100')
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(3200)
  await btn('自动跟随').click()
  await expect(active).toContainText('校验行 5000')
  await expect(inspector).toContainText('数据不一致')
  await btn('单条重跑').click()
  await expect(dialog).toBeVisible()
  assert.deepEqual(await page.evaluate(() => window.calls.findLast(([m]) => m === 'PreviewRun')[1]), {
    retryID: 'long-log',
    caseIDs: ['b_r2'],
  })
  console.log('PASS 5,000 steps, live updates, preserved evidence after finish, failure selection and data-row retry')
  await page.keyboard.press('Escape')
  await btn('新建').click()
  await expect(inspector).toContainText('执行配置')
  await expect(inspector).not.toContainText('数据不一致')
  await page.locator('#case-name').fill('未保存的测试')
  await page.locator('#case-url').fill('https://shop.invalid/')
  await page.locator('#case-steps').fill('打开商品详情')
  await page.locator('#case-expected').fill('商品可见')
  const mode = async (name) => page.locator('.segmented [aria-label="' + name + '"]').click()
  await mode('Playwright 脚本')
  const code = page.locator('.cm-content')
  await expect(btn('复制脚本')).toBeDisabled()
  await btn('填入示例').click()
  await expect(code).toContainText('getByPlaceholder')
  await code.fill('await page.title()')
  await mode('AI 操作')
  await mode('Playwright 脚本')
  await expect(code).toHaveText('await page.title()')
  await btn('填入示例').click()
  await expect(page.getByRole('alertdialog')).toContainText('替换当前脚本')
  await btn('取消', page.getByRole('alertdialog')).click()
  await expect(code).toHaveText('await page.title()')
  await btn('填入示例').click()
  await btn('替换脚本').click()
  await expect(code).toContainText('getByPlaceholder')
  await code.fill('await page.title()')
  await mode('ego lite')
  await expect(code).toHaveAttribute('aria-label', 'ego lite 脚本')
  await code.fill('await page.snapshot()')
  await mode('无头')
  await expect(code).toHaveText('await page.title()')
  await mode('YAML')
  await expect(code).toContainText('商品可见')
  await code.fill('tasks: [{name: draft, flow: [{sleep: 123}]}]')
  await btn('切换到深色').click()
  await expect(code).toContainText('sleep: 123')
  await btn('切换到浅色').click()
  await mode('AI 操作')
  await expect(page.locator('#case-steps')).toHaveValue('打开商品详情')
  await mode('ego lite')
  await mode('ego lite 脚本')
  await expect(code).toHaveText('await page.snapshot()')
  await mode('YAML')
  await expect(code).toContainText('sleep: 123')
  await page.evaluate(() => {
    window.noNode = true
  })
  await btn('保存').click()
  await btn('管理运行环境', page.locator('.global-error')).click()
  await expect(btn('安装缺失组件')).toBeDisabled()
  await btn('官方下载').click()
  assert(await page.evaluate(() => window.openedNodePage))
  await tab('端到端测试')
  await expect(code).toContainText('sleep: 123')
  await expect(page.locator('#case-name')).toHaveValue('未保存的测试')
  await expect(inspector).toContainText('Node.js')
  assert.equal(await page.evaluate(() => window.calls.filter(([m]) => m === 'InstallRuntime').length), 3)
  assert.deepEqual(errors, [])
  console.log(
    'PASS lazy script examples, replacement confirmation, independent script drafts and preserved YAML through missing runtime',
  )
  await mode('AI 操作')
  await page.evaluate(() => {
    window.delaySave = true
  })
  const name = page.locator('#case-name')
  const steps = page.locator('#case-steps')
  await btn('保存').click()
  await page.waitForFunction(() => !!window.finishSave)
  await steps.fill('保存时继续编辑')
  await page.evaluate(() => window.finishSave())
  await expect(tree.locator('[data-case="newly-saved"] .case-link')).toHaveAttribute('aria-current', 'true')
  await expect(steps).toHaveValue('保存时继续编辑')
  await expect(steps).toBeFocused()
  await expect(page.locator('.unsaved')).toBeVisible()
  // Navigate away while the write is in flight. The editor may be remounted
  // and the user can select a different case before the first write resolves.
  await steps.press('Control+s')
  await page.waitForFunction(() => !!window.finishSave)
  await tab('运行环境')
  await tab('端到端测试')
  await tree.locator('[data-case="a"] .case-link').click()
  await btn('放弃并切换').click()
  await name.fill('新选中的用例')
  await page.evaluate(() => window.finishSave())
  await expect(page.locator('.toast-notice')).toContainText('用例已保存')
  await expect(tree.locator('[data-case="a"] .case-link')).toHaveAttribute('aria-current', 'true')
  await expect(name).toHaveValue('新选中的用例')
  await expect(steps).toHaveValue('选择一个商品')
  await expect(name).toBeFocused()
  assert.deepEqual(errors, [])
  console.log('PASS typing through first save and case switching before a delayed save completes')
  const win = await browser.newPage({
    viewport: { width: 1280, height: 820 },
    reducedMotion: 'reduce',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0',
  })
  win.setDefaultTimeout(5000)
  win.on('pageerror', (e) => errors.push(e.message))
  await win.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()))
  await win.addInitScript({
    content: '(' + mockDesktop.toString() + ')(' + JSON.stringify(seed) + ');(' + bridge.toString() + ')()',
  })
  await win.goto(url)
  const winTab = (name) => btn(name, win.getByRole('navigation', { name: '工作空间' })).click()
  await expect(btn('全局搜索', win)).toHaveAttribute('title', '全局搜索 (Ctrl K)')
  await expect(win.locator('.search-box kbd')).toHaveText('Ctrl F')
  await win.keyboard.press('Control+f')
  await expect(win.getByLabel('搜索用例')).toBeFocused()
  await win.keyboard.press('Control+k')
  await expect(win.getByRole('dialog')).toBeVisible()
  await win.keyboard.press('Escape')
  assert(
    await win.evaluate(() =>
      ['F5', 'r'].every(
        (key) => !window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true, ctrlKey: key === 'r' })),
      ),
    ),
  )
  await winTab('模型配置')
  await expect(win.locator('.config-hint')).toContainText('凭据管理器')
  await winTab('Agent 接入')
  await expect(win.locator('.console-hint').filter({ hasText: 'PowerShell' })).toBeVisible()
  await winTab('运行环境')
  await expect(win.locator('.runtime-summary')).toContainText('标准组件 7 / 8 就绪')
  await expect(win.getByRole('region', { name: 'Microsoft Edge' })).toContainText('验证可用性')
  await win.locator('.runtime-tools summary').click()
  await expect(win.locator('.runtime-tools')).toContainText('Windows 10')
  await btn('Node.js 详情', win).click()
  await expect(win.locator('#runtime-node')).toContainText('node.exe')
  await btn('Midscene 详情', win).click()
  await expect(win.locator('#runtime-midscene')).toContainText(
    'C:\\Users\\测试 用户\\AppData\\Roaming\\Midscene Workbench\\runtime\\midscene',
  )
  await expect(btn('修复 Midscene', win)).toBeEnabled()
  if (process.env.WB_UI_SHOTS) await win.screenshot({ path: join(process.env.WB_UI_SHOTS, 'runtime-windows.png') })
  await win.setViewportSize({ width: 360, height: 480 })
  const toggle = await btn('切换到深色', win).boundingBox()
  assert(toggle.width >= 24 && toggle.height >= 24 && toggle.x + toggle.width <= 360)
  await btn('切换到深色', win).click()
  await btn('修复 Midscene', win).scrollIntoViewIfNeeded()
  for (const el of await win.locator('.runtime-page, .runtime-items, .runtime-detail:visible').all()) {
    assert(await el.evaluate((item) => item.scrollWidth <= item.clientWidth + 2), 'Windows path should wrap on narrow displays')
  }
  if (process.env.WB_UI_SHOTS) await win.screenshot({ path: join(process.env.WB_UI_SHOTS, 'runtime-windows-dark.png') })
  assert.deepEqual(errors, [])
  await win.close()
  console.log('PASS Windows keyboard, credential and PowerShell labels, Edge detection and long paths at 360 px')
} finally {
  await browser.close()
  await server.close()
}
