// Use the signed MyGo app verbatim so the DMG and update archive match.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { appName, guideTitle } from '../src/brand.ts'
import { hasMacIdentity, macIdentity, verifyMacApp, verifyMacImage } from './macos-signing.ts'

if (process.platform !== 'darwin') throw Error('独立应用打包需要 macOS')
const repo = resolve(import.meta.dirname, '..')
const arch = process.argv[2]
if (!['arm64', 'amd64'].includes(arch)) throw Error('请运行 pnpm build:portable')
const build = join(repo, 'build', 'darwin-' + arch)
const source = join(build, appName + '.app')
if (!existsSync(source)) throw Error('请先运行 pnpm build')
const stage = mkdtempSync(join(realpathSync(tmpdir()), 'midscene-portable-'))
const contents = join(stage, 'distribution')
const app = join(contents, appName + '.app')
const resources = join(app, 'Contents', 'Resources')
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
  if (!existsSync(join(resources, 'runner', 'runtime', 'manifest.json'))) throw Error('缺少独立版执行资源')
  const signed = hasMacIdentity()
  if (signed) verifyMacApp(app)
  else run('/usr/bin/codesign', ['--verify', '--strict', app])
  copy(join(resources, guideTitle + '.html'), join(contents, guideTitle + '.html'))
  symlinkSync('/Applications', join(contents, 'Applications'))
  const filename = appName + '-' + arch + '.dmg'
  const image = join(stage, filename)
  run('/usr/bin/hdiutil', ['create', '-volname', appName, '-srcfolder', contents, '-format', 'ULMO', '-fs', 'HFS+', image])
  if (signed) {
    run('/usr/bin/codesign', ['--sign', macIdentity, '--timestamp=none', image])
    verifyMacImage(image)
  }
  run('/usr/bin/hdiutil', ['verify', image])
  const appKiB = Number(execFileSync('/usr/bin/du', ['-sk', app], { encoding: 'utf8' }).split('\t')[0])
  const imageMiB = statSync(image).size / 1048576
  console.log('应用 ' + (appKiB / 1024).toFixed(2) + ' MiB · DMG ' + imageMiB.toFixed(2) + ' MiB')
  if (appKiB > 25 * 1024 || imageMiB > 10) throw Error('超出轻量安装包预算')
  // MyGo replaces the platform directory on each ordinary build.
  const out = join(repo, 'build', 'portable', 'darwin-' + arch)
  mkdirSync(out, { recursive: true })
  // Only replace a previous successful build after validating the new image.
  const dest = join(out, appName + '.app')
  const checksum = createHash('sha256').update(readFileSync(image)).digest('hex')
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
  writeFileSync(join(out, filename + '.sha256'), checksum + '  ' + filename + '\n')
  console.log('生成独立应用和磁盘映像 ' + out)
} finally {
  rmSync(stage, { force: true, recursive: true })
}
