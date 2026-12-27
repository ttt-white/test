// Exercise MyGo's production updater against a disposable copy of the preceding
// release. The probe is an extra executable, leaving the delta base untouched.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { appName } from '../src/brand.ts'
import { identifier, updates } from './distribution.ts'
import { readRelease } from './release-notes.mjs'
import { verifyUpdateFile } from './release-signature.mjs'

assert.equal(process.platform, 'darwin', '客户端升级验收需要 macOS')
const { version, notes, history } = readRelease()
const from = history[0]?.version
assert(from, '需要上一个正式版作为升级起点')
const live = process.argv.includes('--live')
const arch = execFileSync('go', ['env', 'GOARCH'], { encoding: 'utf8' }).trim()
assert(['amd64', 'arm64'].includes(arch), '需要 macOS 的 arm64 或 amd64 构建环境')
const target = 'darwin-' + arch
const manifest = 'update-' + target + '.json'
const bundle = appName + '.app'
const feed = 'https://github.com/' + updates.github + '/releases/latest/download/' + manifest
const run = (cmd, args, opts) => execFileSync(cmd, args, { encoding: 'utf8', ...opts })

function archive(number) {
  const fileName = 'test-' + number + '-' + target + '.tar.gz'
  const locations = number === from || live ? ['downloaded', 'releases'] : ['releases', 'downloaded']
  const dir = locations
    .map((base) => resolve('build', base, 'v' + number))
    .find((dir) => existsSync(join(dir, manifest)) && existsSync(join(dir, fileName)))
  assert(dir, '请先将 v' + number + ' 的清单和更新包放入 build/releases/v' + number)
  const file = join(dir, fileName)
  const metadata = JSON.parse(readFileSync(join(dir, manifest), 'utf8'))
  assert.equal(metadata.version, number)
  verifyUpdateFile(file, metadata, { target, version: number })
  return { dir, file, metadata }
}
const old = archive(from)
const next = archive(version)
const delta = next.metadata.deltas?.some((d) => d.from === from)
const modes = live ? ['live'] : delta ? ['delta', 'fallback'] : ['archive']
const root = mkdtempSync(join(realpathSync(tmpdir()), 'workbench-upgrade-'))
try {
  const expected = join(root, 'expected')
  mkdirSync(expected)
  run('/usr/bin/tar', ['-xzf', next.file, '-C', expected])
  const probe = join(root, 'verify-update')
  const flags = {
    production: 1,
    packageName: appName,
    packageVersion: from,
    packageIdentifier: identifier,
    packageUpdateFeed: feed,
    packageUpdateKey: updates.publicKey,
    packageUpdateTarget: target,
  }
  const ldflags = Object.entries(flags)
    .map(([key, value]) => '-X github.com/egoist/mygo.' + key + '=' + value)
    .join(' ')
  run('go', ['test', '-c', '-tags', 'mygo_updates,mygo_noinspector', '-ldflags', ldflags, '-o', probe, './backend'], {
    stdio: 'inherit',
  })
  for (const mode of modes) {
    const home = join(root, 'workbench-upgrade-' + mode)
    mkdirSync(home)
    const app = join(home, bundle)
    run('/usr/bin/tar', ['-xzf', old.file, '-C', home])
    run('/usr/bin/codesign', ['--verify', '--strict', app])
    const executable = join(app, 'Contents', 'MacOS', 'verify-update')
    copyFileSync(probe, executable)
    const env = {
      HOME: home,
      TMPDIR: home,
      PATH: '/usr/bin:/bin',
      MIDSCENE_WORKBENCH_HOME: join(home, 'workspace'),
      TEST_UPGRADE_MODE: mode,
      TEST_UPGRADE_DIR: next.dir,
      TEST_UPGRADE_FROM: from,
      TEST_UPGRADE_VERSION: version,
      TEST_UPGRADE_NOTES: notes,
    }
    run(executable, ['-test.run=^TestIsolatedUpgrade$', '-test.v'], { cwd: home, env, stdio: 'inherit', timeout: 180000 })
    // On macOS MyGo swaps bundles only after the old process exits.
    const mark = join(home, '.' + bundle + '.previous', 'update')
    for (let i = 0; i < 200 && !existsSync(mark); i++) await pause(50)
    assert.equal(readFileSync(mark, 'utf8').trim(), version)
    run('/usr/bin/codesign', ['--verify', '--strict', app])
    run('/usr/bin/diff', ['-rq', join(expected, bundle), app], { stdio: 'inherit' })
    console.log('PASS', from, '→', version, target, mode, '升级后应用与正式包一致')
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
