// Exercise the shipping runner from an unrelated directory with a new HOME.
// No model, account, real schedule or user workspace is needed for this check.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { promisify } from 'node:util'

if (process.platform !== 'darwin') throw Error('独立应用验收需要 macOS')
const run = promisify(execFile)
const build = resolve(import.meta.dirname, '..', 'build', 'portable', 'darwin-' + process.arch)
const dmg = join(build, 'Midscene-Workbench-' + process.arch + '.dmg')
if (!existsSync(dmg)) throw Error('请先运行 pnpm build:portable')
await run('/usr/bin/hdiutil', ['verify', dmg])
const cwd = mkdtempSync(join(tmpdir(), 'workbench-portable-'))
const mount = join(cwd, 'image')
let attached = false
const app = join(cwd, 'Midscene Workbench.app')
const home = join(cwd, 'empty workspace')
const exe = join(app, 'Contents', 'MacOS', 'test')
const env = { HOME: cwd, PATH: '/usr/bin:/bin', MIDSCENE_WORKBENCH_HOME: home, TMPDIR: cwd, LANG: 'en_US.UTF-8' }
const seen = []
const server = createServer((req, res) => {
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
  await run('/usr/bin/ditto', [join(mount, 'test.app'), app])
  await run('/usr/bin/hdiutil', ['detach', mount])
  attached = false
  await run('/usr/bin/codesign', ['--verify', '--strict', app])
  const root = join(app, 'Contents', 'Resources', 'runner')
  assert(!readdirSync(root).some((name) => name.startsWith('.env') || name === 'workspace.json' || name === 'runs'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  // Exercise the installed observation code with one saved E2E case. A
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
      ],
    }),
  )
  const service = spawn(exe, ['workbench-service'], { cwd, env, stdio: ['ignore', 'ignore', 'inherit'] })
  const stopped = once(service, 'exit')
  try {
    for (let i = 0; i < 200 && !existsSync(join(home, 'service.sock')) && service.exitCode === null; i++) await pause(50)
    assert(existsSync(join(home, 'service.sock')), '临时服务启动失败')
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
    const runs = join(home, 'runs')
    const batches = readdirSync(runs)
      .map((name) => JSON.parse(readFileSync(join(runs, name, 'result.json'), 'utf8')))
      .sort((a, b) => a.started - b.started)
    assert.equal(batches.length, 4)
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
    console.log('通过独立包验收 · 从磁盘映像安装、应用签名、隔离运行、Chromium 自检、YAML 换序、查询参数、截图与调用动线')
  } finally {
    if (service.exitCode === null) service.kill('SIGTERM')
    await stopped
  }
} finally {
  server.close()
  if (attached) await run('/usr/bin/hdiutil', ['detach', mount])
  rmSync(cwd, { recursive: true, force: true })
}
