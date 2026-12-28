// Exercise the shipping runner from an unrelated directory with a new HOME.
// No real provider, account, schedule or user workspace is needed for this check.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { appName, guideTitle } from '../src/brand.ts'
import { nativeWindow, withService } from './native-workbench.mjs'

if (process.platform !== 'darwin') throw Error('独立应用验收需要 macOS')
const run = promisify(execFile)
const arch = process.arch === 'x64' ? 'amd64' : process.arch
const build = resolve(import.meta.dirname, '..', 'build', 'portable', 'darwin-' + arch)
const dmg = join(build, appName + '-' + arch + '.dmg')
if (!existsSync(dmg)) throw Error('请先运行 pnpm build:portable')
await run('/usr/bin/hdiutil', ['verify', dmg])
const cwd = mkdtempSync(join(tmpdir(), 'workbench-portable-'))
const mount = join(cwd, 'image')
let attached = false
const app = join(cwd, appName + '.app')
const home = join(cwd, 'empty workspace')
const exe = join(app, 'Contents', 'MacOS', appName)
const env = {
  HOME: cwd,
  PATH: dirname(process.execPath) + ':/usr/bin:/bin',
  MIDSCENE_WORKBENCH_HOME: home,
  TMPDIR: cwd,
  LANG: 'en_US.UTF-8',
  npm_config_prefix: join(cwd, 'prefix'),
  npm_config_cache: join(cwd, 'npm-cache'),
  PLAYWRIGHT_BROWSERS_PATH: join(cwd, 'browsers'),
}
const seen = []
const cleanDownload = process.env.WORKBENCH_VERIFY_DOWNLOAD === '1'
let clicks = 0,
  plans = 0
const fakeKey = 'portable-only-model'

const server = createServer(async (req, res) => {
  if (req.url === '/v1/chat/completions') {
    if (req.headers.authorization !== 'Bearer ' + fakeKey) {
      res.writeHead(401)
      res.end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    let content = 'unexpected'
    if (body.includes('GUI click grounding')) content = '<|point|>[500,500]<|/point|>'
    else if (body.includes('<action-type>'))
      content =
        plans++ === 0
          ? '<planning>Click</planning><log>Tap</log><action-type>Tap</action-type><action-param-json>{"locate":{"prompt":"Click me","point":[500,500]}}</action-param-json>'
          : '<planning>Done</planning><complete success="true">Done</complete>'
    else if (body.includes('StatementIsTruthy'))
      content = '<data-json>{"StatementIsTruthy":' + String(clicks > 0) + '}</data-json>'
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        id: 'fixture',
        object: 'chat.completion',
        model: 'deepseek-flash',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    )
    return
  }
  if (req.url === '/clicked') clicks++
  if (req.url === '/record') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><input id="order"><div style="height:1800px"></div><button data-testid="submit">Submit</button>')
    return
  }
  if (req.url === '/start') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(
      `<title>Portable</title><button data-testid="submit" style="position:absolute;inset:0;width:100%;height:100%" onclick="this.innerText='Done';fetch('/clicked')">Click me</button>`,
    )
    return
  }
  if (req.url?.startsWith('/case-')) seen.push(req.url)
  res.writeHead(200, { 'Content-Type': 'text/html' })
  res.end('<title>Portable</title>')
})
try {
  mkdirSync(home)
  // Copy the actual distributed app, then unmount the image before running
  // it to catch broken dependency links or missing resources in the DMG.
  await run('/usr/bin/hdiutil', ['attach', dmg, '-readonly', '-noautoopen', '-mountpoint', mount])
  attached = true
  assert.equal(readlinkSync(join(mount, 'Applications')), '/Applications')
  assert.deepEqual(
    readFileSync(join(mount, guideTitle + '.html')),
    readFileSync(join(import.meta.dirname, '../public/user-guide.html')),
  )
  await run('/usr/bin/ditto', [join(mount, appName + '.app'), app])
  await run('/usr/bin/hdiutil', ['detach', mount])
  attached = false
  await run('/usr/bin/codesign', ['--verify', '--strict', app])
  const plist = join(app, 'Contents', 'Info.plist')
  const info = JSON.parse((await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist])).stdout)
  assert.equal(info.CFBundleIdentifier, 'com.example.apptest')
  assert.equal(info.CFBundleName, appName)
  assert.equal(info.CFBundleDisplayName, appName)
  assert.equal(info.CFBundleDevelopmentRegion, 'zh-Hans')
  assert.deepEqual(info.CFBundleLocalizations, ['zh-Hans'])
  assert.equal(info.CFBundleExecutable, appName)
  const resources = join(app, 'Contents', 'Resources')
  assert(statSync(join(resources, info.CFBundleIconFile)).size > 0)
  assert.deepEqual(readFileSync(join(resources, 'icon.png')), readFileSync(join(import.meta.dirname, '../resources/icon.png')))
  const root = join(resources, 'runner')
  assert(!readdirSync(root).some((name) => name.startsWith('.env') || name === 'workspace.json' || name === 'runs'))
  assert(statSync(dmg).size <= 10 * 1048576)
  assert(Number((await run('/usr/bin/du', ['-sk', app])).stdout.split('\t')[0]) <= 25 * 1024)
  assert.deepEqual(readdirSync(root).sort(), ['e2e', 'package.json', 'runtime'])
  for (const name of readdirSync(root, { recursive: true })) assert(!/(^|\/)(node_modules|bin|browsers|\.env.*)(\/|$)/.test(name))
  // Simulate a moved/missing Node binary even on Macs with Homebrew installed.
  writeFileSync(join(home, 'node-path'), join(cwd, 'missing', 'node'))
  mkdirSync(env.PLAYWRIGHT_BROWSERS_PATH)
  const require = createRequire(import.meta.url)
  const { registry } = createRequire(require.resolve('playwright'))('playwright-core/lib/coreBundle').registry
  if (!cleanDownload)
    for (const name of ['chromium', 'chromium-headless-shell', 'ffmpeg']) {
      const entry = registry.findExecutable(name)
      if (!existsSync(entry.executablePath())) throw Error('请先使用 pnpm exec playwright install chromium 准备开发机验收缓存')
      cpSync(entry.directory, join(env.PLAYWRIGHT_BROWSERS_PATH, entry.directory.split('/').at(-1)), {
        recursive: true,
        verbatimSymlinks: true,
        mode: constants.COPYFILE_FICLONE,
      })
    }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  const openWindow = await nativeWindow(cwd)
  // First launch with the default sample library before testing an upgrade.
  const fresh = join(cwd, 'fresh workspace')
  mkdirSync(fresh)
  writeFileSync(join(fresh, 'node-path'), join(cwd, 'missing', 'node'))
  const first = { ...env, MIDSCENE_WORKBENCH_HOME: fresh }
  await withService(exe, first, () => openWindow(first, 'fresh'))
  assert(!existsSync(join(fresh, 'runtime')), '首次打开工作台不应安装环境')
  assert.deepEqual(readdirSync(join(fresh, 'runs')), [], '首次打开工作台不应启动测试')
  // Exercise the installed observation code with saved E2E cases. A
  // transient YAML file or browser smoke test must never create a flow.
  writeFileSync(
    join(home, 'workspace.json'),
    JSON.stringify({
      selected: 'env',
      providers: [],
      video: 'off',
      cases: [
        {
          id: 'portable-observation',
          name: 'portable',
          mode: 'script',
          url: 'http://127.0.0.1:' + port + '/start',
          script: "await page.evaluate(async()=>{await fetch('/orders/123?page=sample-value');await fetch('/summary')})",
        },
        {
          id: 'portable-ai',
          mode: 'ai',
          name: 'AI fixture',
          steps: '点击按钮',
          expected: '页面显示「Done」',
          url: 'http://127.0.0.1:' + port + '/start',
        },
      ],
    }),
  )
  const priorDir = join(home, 'runs', 'previous-release')
  mkdirSync(priorDir, { recursive: true })
  const prior = JSON.stringify({
    id: 'previous-release',
    status: 'passed',
    started: 1600000000000,
    cases: [{ id: 'portable-observation', name: 'portable', status: 'passed', steps: [{ text: '既有步骤' }] }],
  })
  writeFileSync(join(priorDir, 'result.json'), prior)
  writeFileSync(join(priorDir, 'summary.json'), JSON.stringify({ Schema: 1 }))
  await withService(exe, env, async () => {
    await assert.rejects(
      run(exe, ['e2e', '--smoke', '--headless'], { cwd, env }),
      (e) => e.code === 6 && e.stderr.includes('RUNTIME_MISSING'),
    )
    await openWindow(env)
    console.log(
      '无 Node 原生窗口启动、用例保存、旧历史和截图对比通过。正在验证隔离安装，浏览器使用' +
        (cleanDownload ? '全新下载' : '临时缓存副本'),
    )
    await run('go', ['test', '-count=1', '-run', '^TestPortableRuntimeRPC$', '-v', './backend'], {
      cwd: resolve(import.meta.dirname, '..'),
      env: { ...process.env, WORKBENCH_VERIFY_HOME: home },
      timeout: 780000,
    }).catch((error) => {
      throw Error(error.stdout + error.stderr)
    })
    for (const name of ['a', 'b'])
      writeFileSync(
        join(cwd, name + '.yaml'),
        'web: {url: "http://127.0.0.1:' + port + '/case-' + name + '?id=3&id=4#confirm"}\ntasks: [{flow: [{sleep: 20}]}]\n',
      )
    for (const args of [
      ['--smoke'],
      ['--yaml', 'a.yaml', '--yaml', 'b.yaml'],
      ['--yaml', 'b.yaml', '--yaml', 'a.yaml'],
      ['--case', 'portable-observation'],
    ]) {
      await run(exe, ['e2e', '--headless', ...args], { cwd, env, timeout: 110000 })
    }
    // Exercise the shipped recorder with trusted browser input in a new
    // context. Its resulting script must never contain the typed value.
    const recorder = `import { chromium } from 'playwright'
      import { recordActions } from './e2e/manual-recorder.mjs'
      import { flushScrollEvents } from './e2e/scroll.ts'
      import assert from 'node:assert/strict'
      const stable=process.platform==='darwin'&&(await import('node:fs')).existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      const browser=await chromium.launch({headless:true,...(stable?{channel:'chrome'}:{})})
      try{
        const page=await browser.newPage()
        const origin='http://127.0.0.1:'+process.env.TEST_PORT
        const script=await recordActions(page,origin)
        await page.goto(origin+'/record')
        await page.locator('#order').fill('fixture-only')
        await page.getByTestId('submit').click()
        await page.evaluate(() => scrollTo(0, 135))
        await flushScrollEvents(page)
        assert.match(script(), /click\\(\\)[\\s\\S]+top: 135/)
        assert.match(script(), /fill\\([\\s\\S]+scrollTo\\([\\s\\S]+getByTestId\\("submit"\\)\\.click\\(\\)/)
        assert(!script().includes('fixture-only'))
      }finally{await browser.close()}`
    await run(process.execPath, ['--import', './e2e/runtime-loader.mjs', '--input-type=module', '--eval', recorder], {
      cwd: root,
      env: { ...env, TEST_PORT: String(port), WB_PLAYWRIGHT_ROOT: join(cwd, 'prefix/lib/node_modules/playwright') },
      timeout: 45000,
    })
    const modelEnv = {
      ...env,
      MIDSCENE_MODEL_NAME: 'deepseek-flash',
      MIDSCENE_MODEL_FAMILY: 'deepseek',
      MIDSCENE_MODEL_PROTOCOL: 'openai-chat',
      MIDSCENE_MODEL_API_KEY: fakeKey,
      MIDSCENE_MODEL_BASE_URL: 'http://127.0.0.1:' + port + '/v1',
    }
    await run(exe, ['e2e', '--headless', '--case', 'portable-ai', '--model', 'env'], { cwd, env: modelEnv, timeout: 110000 })
    assert.equal(clicks, 1)
    assert(plans >= 2)
    const runs = join(home, 'runs')
    assert.equal(readFileSync(join(priorDir, 'result.json'), 'utf8'), prior)
    const workspace = JSON.parse(readFileSync(join(home, 'workspace.json'), 'utf8'))
    assert.deepEqual(
      workspace.cases.map((c) => [c.id, c.mode]),
      [
        ['portable-observation', 'script'],
        ['portable-ai', 'ai'],
      ],
    )
    const batches = readdirSync(runs)
      .filter((name) => name !== 'previous-release')
      .map((name) => JSON.parse(readFileSync(join(runs, name, 'result.json'), 'utf8')))
      .sort((a, b) => a.started - b.started)
    assert.equal(batches.length, 6)
    const baseOnly = batches.shift()
    assert.equal(baseOnly.status, 'passed')
    assert.equal(baseOnly.cases[0].id, 'portable-observation')
    assert.equal(baseOnly.cases[0].capture.count, 2)
    assert(!JSON.stringify(baseOnly).includes('sample-value'))
    const ai = batches[4]
    assert(ai.replay && ai.cases[0].generated && ai.cases[0].capture.calls[0].path === '/clicked')
    assert(existsSync(join(runs, ai.id, 'timeline.json')))
    const { script } = JSON.parse(readFileSync(join(runs, ai.id, 'playwright-0.json'), 'utf8'))
    assert.equal(script.match(/\.click\(/g)?.length, 1)
    assert.match(script, /getByTestId\("submit"\)\.click\(\)[\s\S]+Done.*toBeVisible/)
    assert(!script.includes(fakeKey) && !script.includes('throw new'))
    assert(!JSON.stringify(batches).includes(fakeKey))
    assert(batches.slice(0, 3).every((b) => b.cases.every((c) => !c.capture)))
    const capture = batches[3].cases[0].capture
    assert.equal(capture.count, 2)
    assert.deepEqual(
      capture.calls.map((c) => [c.method, c.path, c.query, c.status]),
      [
        ['GET', '/orders/{param1}', ['page'], 200],
        ['GET', '/summary', [], 200],
      ],
    )
    assert(!JSON.stringify(capture).includes('sample-value'))
    assert(!existsSync(join(runs, batches[3].id, 'flow-0.json')))
    assert(batches.every((b) => b.status === 'passed' && b.cases.every((c) => c.screenshot)))
    assert(batches[0].smoke)
    const ids = batches[1].cases.map((c) => c.id)
    assert.equal(new Set(ids).size, 2)
    assert.deepEqual(ids, batches[2].cases.map((c) => c.id).reverse())
    assert.deepEqual(seen.sort(), ['/case-a?id=3&id=4', '/case-a?id=3&id=4', '/case-b?id=3&id=4', '/case-b?id=3&id=4'])
    console.log(
      '通过独立包验收 · 从磁盘映像安装、应用签名、无 Node 启动和 HTTP、隔离安装、Chromium 自检、YAML 换序、脚本、滚动录制、本地模拟模型 AI 操作、独立脚本草稿、回放索引、截图与调用动线',
    )
  })
} finally {
  server.close()
  if (attached) await run('/usr/bin/hdiutil', ['detach', mount])
  rmSync(cwd, { recursive: true, force: true })
}
