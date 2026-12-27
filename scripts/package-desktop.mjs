// Optional local macOS distribution. Build a second app from the signed MyGo
// output. Never walk the project root or copy workspace, .env or user profiles.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { appDisplayName, appName } from '../src/brand.ts'

if (process.platform !== 'darwin') throw Error('独立应用打包需要 macOS')
const repo = resolve(import.meta.dirname, '..')
const build = join(repo, 'build', 'darwin-' + process.arch)
const source = join(build, appName + '.app')
if (!existsSync(source)) throw Error('请先运行 pnpm build')
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'midscene-portable-'))
const contents = join(stage, 'distribution')
const app = join(contents, appName + '.app')
const root = join(app, 'Contents', 'Resources', 'runner')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' })
function copy(src, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  cpSync(src, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => !['.bin', '.DS_Store'].includes(basename(path)) && !basename(path).startsWith('.env'),
  })
}
try {
  copy(source, app)
  // Copy just the runner source, excluding manual or user-created test files.
  const files =
    'agent.ts api-flow.ts capture.mjs cases.spec.ts ego-runtime.mjs ego-video.ts ego.spec.ts ego.ts environment.mjs failures.ts families.json login.ts manual-recorder.mjs native-select.ts playwright.config.ts record.ts replay.mjs reporter.ts runtime-check.mjs runtime-loader.mjs scheduled.ts settings.ts smoke.spec.ts todo.ts verify.mjs yaml-check.mjs yaml.ts'.split(
      ' ',
    )
  for (const name of files) copy(join(repo, 'e2e', name), join(root, 'e2e', name))
  const manifest = json(join(repo, 'runtime', 'manifest.json'))
  const project = json(join(repo, 'package.json'))
  assert.equal(manifest.schema, 1)
  assert.equal(project.engines.node, '>=' + manifest.node + '.0.0')
  for (const dep of ['playwright', '@playwright/test'])
    assert.equal(project.devDependencies[dep], manifest.playwright, dep + ' 与发布清单不一致')
  copy(join(repo, 'runtime', 'manifest.json'), join(root, 'runtime', 'manifest.json'))
  for (const component of ['base', 'midscene']) {
    const source = join(repo, 'runtime', component)
    const { dependencies } = json(join(source, 'package.json'))
    const lock = json(join(source, 'package-lock.json'))
    assert.equal(lock.lockfileVersion, 3)
    assert.deepEqual(lock.packages[''].dependencies, dependencies, component + ' 的锁文件未同步')
    if (component === 'base') assert.equal(dependencies['js-yaml'] + '-' + dependencies.dotenv, manifest.base)
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path) continue
      assert(
        !/(?:^|\/)node_modules\/(?:@playwright\/test|playwright|playwright-core)$/.test(path),
        '执行组件不能引入另一套 Playwright',
      )
      assert(
        entry.integrity && entry.resolved?.startsWith('https://registry.npmjs.org/'),
        '组件需要带完整性校验的 npm 锁定来源 ' + path,
      )
    }
    for (const [name, version] of Object.entries(dependencies)) {
      assert.equal(lock.packages['node_modules/' + name].version, version)
      if (component === 'midscene') assert.equal(version, manifest.midscene)
      if ((project.devDependencies[name] ?? project.dependencies[name]) !== version) throw Error(name + ' 版本清单与项目不一致')
    }
    for (const name of ['package.json', 'package-lock.json']) copy(join(source, name), join(root, 'runtime', component, name))
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'testwing-local-runner', private: true, type: 'module' }))
  run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app])
  run('/usr/bin/codesign', ['--verify', '--strict', app])
  copy(join(repo, 'public', 'user-guide.html'), join(contents, '测翼使用手册.html'))
  symlinkSync('/Applications', join(contents, 'Applications'))
  const filename = appName + '-' + process.arch + '.dmg'
  const image = join(stage, filename)
  run('/usr/bin/hdiutil', ['create', '-volname', appDisplayName, '-srcfolder', contents, '-format', 'UDZO', '-fs', 'HFS+', image])
  run('/usr/bin/hdiutil', ['verify', image])
  const appKiB = Number(execFileSync('/usr/bin/du', ['-sk', app], { encoding: 'utf8' }).split('\t')[0])
  const imageMiB = statSync(image).size / 1048576
  console.log('应用 ' + (appKiB / 1024).toFixed(2) + ' MiB · DMG ' + imageMiB.toFixed(2) + ' MiB')
  if (appKiB > 25 * 1024 || imageMiB > 10) throw Error('超出轻量安装包预算')
  // MyGo replaces the platform directory on each ordinary build.
  const out = join(repo, 'build', 'portable', 'darwin-' + process.arch)
  mkdirSync(out, { recursive: true })
  // Only replace a previous successful build after validating the new image.
  const dest = join(out, appName + '.app')
  const previous = join(stage, 'previous.app')
  if (existsSync(dest)) renameSync(dest, previous)
  try {
    renameSync(app, dest)
    renameSync(image, join(out, filename))
  } catch (error) {
    if (existsSync(dest)) renameSync(dest, app)
    if (existsSync(previous)) renameSync(previous, dest)
    throw error
  }
  console.log('生成独立应用和磁盘映像 ' + out)
} finally {
  rmSync(stage, { force: true, recursive: true })
}
