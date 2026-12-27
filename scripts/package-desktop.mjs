// Optional local macOS distribution. Build a second app from the signed MyGo
// output. Never walk the project root or copy workspace, .env or user profiles.
import { prepareRunner } from './package-runner.mjs'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  statSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { appName, guideTitle } from '../src/brand.ts'

if (process.platform !== 'darwin') throw Error('独立应用打包需要 macOS')
const repo = resolve(import.meta.dirname, '..')
const build = join(repo, 'build', 'darwin-' + process.arch)
const source = join(build, appName + '.app')
if (!existsSync(source)) throw Error('请先运行 pnpm build')
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'midscene-portable-'))
const contents = join(stage, 'distribution')
const app = join(contents, appName + '.app')
const root = join(app, 'Contents', 'Resources', 'runner')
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
  prepareRunner(root)
  run('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app])
  run('/usr/bin/codesign', ['--verify', '--strict', app])
  copy(join(repo, 'public', 'user-guide.html'), join(contents, guideTitle + '.html'))
  symlinkSync('/Applications', join(contents, 'Applications'))
  const filename = appName + '-' + process.arch + '.dmg'
  const image = join(stage, filename)
  run('/usr/bin/hdiutil', ['create', '-volname', appName, '-srcfolder', contents, '-format', 'UDZO', '-fs', 'HFS+', image])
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
