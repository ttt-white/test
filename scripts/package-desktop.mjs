// Optional local macOS distribution. Build a second app from the signed MyGo
// output. Never walk the project root or copy workspace, .env or user profiles.
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

if (process.platform !== 'darwin') throw Error('独立应用打包需要 macOS')
const require = createRequire(import.meta.url)
const repo = resolve(import.meta.dirname, '..')
const build = join(repo, 'build', 'darwin-' + process.arch)
const source = join(build, 'test.app')
if (!existsSync(source)) throw Error('请先运行 pnpm build')
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'midscene-portable-'))
const contents = join(stage, 'distribution')
const app = join(contents, 'test.app')
const root = join(app, 'Contents', 'Resources', 'runner')
const store = join(repo, 'node_modules', '.pnpm')
const copied = new Set()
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
// pnpm puts each package and its private dependency links in a separate
// directory. Traverse only the runtime closure and retain relative links.
function include(link) {
  const real = realpathSync(link)
  if (!real.startsWith(store + sep)) throw Error('此命令需要项目内 pnpm 默认依赖布局，请运行 pnpm install --frozen-lockfile')
  const unit = relative(store, real).split(sep)[0]
  if (copied.has(unit)) return
  copied.add(unit)
  const dir = join(store, unit)
  copy(dir, join(root, 'node_modules', '.pnpm', unit))
  function dependencies(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isSymbolicLink()) include(path)
      else if (entry.isDirectory() && entry.name.startsWith('@')) dependencies(path)
    }
  }
  dependencies(join(dir, 'node_modules'))
}
function verifyLinks(path) {
  for (const e of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, e.name)
    if (e.isSymbolicLink()) {
      if (!realpathSync(child).startsWith(root + sep)) throw Error('发现指向安装包外的依赖链接 ' + e.name)
    } else if (e.isDirectory()) verifyLinks(child)
  }
}
try {
  copy(source, app)
  // Copy just the runner source, excluding manual or user-created test files.
  const files =
    'agent.ts api-flow.ts capture.mjs cases.spec.ts ego-runtime.mjs ego-video.ts ego.spec.ts ego.ts environment.mjs failures.ts families.json login.ts manual-recorder.mjs native-select.ts playwright.config.ts record.ts replay.mjs reporter.ts scheduled.ts settings.ts smoke.spec.ts todo.ts verify.mjs yaml-check.mjs yaml.ts'.split(
      ' ',
    )
  for (const name of files) copy(join(repo, 'e2e', name), join(root, 'e2e', name))
  const node = realpathSync(process.execPath)
  copy(node, join(root, 'bin', 'node'))
  copy(join(dirname(node), '..', 'LICENSE'), join(root, 'LICENSE-node.txt'))
  for (const name of [
    '@midscene/core',
    '@midscene/shared',
    '@midscene/web',
    '@playwright/test',
    'playwright',
    'js-yaml',
    'dotenv',
  ]) {
    const link = join(repo, 'node_modules', name)
    include(link)
    const dest = join(root, 'node_modules', name)
    mkdirSync(dirname(dest), { recursive: true })
    symlinkSync(relative(dirname(link), realpathSync(link)), dest)
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'midscene-local-runner', private: true, type: 'module' }))
  const manifest = require.resolve('playwright-core/package.json', { paths: [require.resolve('playwright')] })
  const { browsers } = json(join(dirname(manifest), 'browsers.json'))
  const versions = ['chromium', 'chromium-headless-shell', 'ffmpeg'].map((name) => browsers.find((b) => b.name === name))
  const executable = chromium.executablePath()
  const browserDir = executable.split(sep + 'chromium-' + versions[0].revision + sep)[0]
  for (const { name, revision } of versions) {
    const folder = name.replaceAll('-', '_') + '-' + revision
    const src = join(browserDir, folder)
    if (!existsSync(src)) throw Error('请先运行 pnpm exec playwright install chromium')
    copy(src, join(root, 'browsers', folder))
  }
  verifyLinks(root)
  console.log('已打包 Node ' + process.version + '、' + copied.size + ' 个运行时依赖及 Chromium ' + versions[0].browserVersion)
  run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app])
  run('/usr/bin/codesign', ['--verify', '--strict', app])
  symlinkSync('/Applications', join(contents, 'Applications'))
  const filename = 'Midscene-Workbench-' + process.arch + '.dmg'
  const image = join(stage, filename)
  run('/usr/bin/hdiutil', [
    'create',
    '-volname',
    'Midscene Workbench',
    '-srcfolder',
    contents,
    '-format',
    'UDZO',
    '-fs',
    'HFS+',
    image,
  ])
  run('/usr/bin/hdiutil', ['verify', image])
  // MyGo replaces the platform directory on each ordinary build.
  const out = join(repo, 'build', 'portable', 'darwin-' + process.arch)
  mkdirSync(out, { recursive: true })
  // Only replace a previous successful build after validating the new image.
  const dest = join(out, 'test.app')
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
