// Optional local macOS distribution. Build a second app from the signed MyGo
// output. Never walk the project root or copy workspace, .env or user profiles.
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

if (process.platform !== 'darwin') throw Error('独立应用打包需要 macOS')
const repo = resolve(import.meta.dirname, '..')
const build = join(repo, 'build', 'darwin-' + process.arch)
const source = join(build, 'test.app')
if (!existsSync(source)) throw Error('请先运行 pnpm build')
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'midscene-portable-'))
const contents = join(stage, 'distribution')
const app = join(contents, 'test.app')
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
  if (project.devDependencies.playwright !== manifest.playwright) throw Error('Playwright 版本清单与项目不一致')
  copy(join(repo, 'runtime', 'manifest.json'), join(root, 'runtime', 'manifest.json'))
  for (const component of ['base', 'midscene']) {
    const source = join(repo, 'runtime', component)
    for (const [name, version] of Object.entries(json(join(source, 'package.json')).dependencies)) {
      if ((project.devDependencies[name] ?? project.dependencies[name]) !== version) throw Error(name + ' 版本清单与项目不一致')
    }
    for (const name of ['package.json', 'package-lock.json']) copy(join(source, name), join(root, 'runtime', component, name))
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'midscene-local-runner', private: true, type: 'module' }))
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
  const appKiB = Number(execFileSync('/usr/bin/du', ['-sk', app], {encoding:'utf8'}).split('\t')[0])
  const imageMiB = statSync(image).size / 1048576
  console.log('应用 ' + (appKiB / 1024).toFixed(2) + ' MiB · DMG ' + imageMiB.toFixed(2) + ' MiB')
  if (appKiB > 25 * 1024 || imageMiB > 10) throw Error('超出轻量安装包预算')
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
