import { binaryPath } from 'mygo-cli'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { guideTitle } from '../src/brand.ts'
import { hasMacIdentity, macIdentity } from './macos-signing.ts'
import { prepareRunner } from './package-runner.mjs'
import { readRelease } from './release-notes.mjs'

const bin = binaryPath()
const args = process.argv.slice(2).filter((arg) => arg !== '--portable')
const portable = process.argv.includes('--portable')
const env = { ...process.env }

// Before the first commit Go cannot read a revision for build metadata.
if (existsSync('.git') && spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { stdio: 'ignore' }).status === 1) {
  const flags = spawnSync('go', ['env', 'GOFLAGS'], { encoding: 'utf8' })
  if (flags.status === 0 && !flags.stdout.includes('-buildvcs')) {
    env.GOFLAGS = `${flags.stdout.trim()} -buildvcs=false`.trim()
  }
}

// MyGo must sign exactly what we distribute, including the portable runner.
const platform = args.join(' ').match(/(?:^| )--?platform[= ]([^ ]+)/)?.[1] ?? process.platform
const windows = args[0] === 'build' && /^(?:windows|win32)(?:\/|$)/.test(platform)
// MyGo dev chooses its own identity unless explicitly given -sign.
if (args[0] === 'dev' && platform === 'darwin' && !args.some((arg) => /^--?(sign|web)(=|$)/.test(arg)) && hasMacIdentity()) {
  args.splice(1, 0, '-sign', macIdentity)
}
if (portable) {
  if (process.platform !== 'darwin' || !/^darwin(?:\/(?:amd64|arm64))?$/.test(platform)) throw Error('请在 macOS 上打包独立版')
  args.push('-skip-dmg')
}
delete env.MYGO_DESKTOP_STAGE
let stage
try {
  if (windows || portable) {
    const { version } = readRelease()
    const override = args.join(' ').match(/(?:^| )--?version[= ]v?([^ ]+)/)?.[1]
    if (override && override !== version) throw Error('请先同步 package.json 版本和中文更新日志')
    mkdirSync('.mygo', { recursive: true })
    stage = mkdtempSync(resolve('.mygo', 'desktop-'))
    prepareRunner(join(stage, 'runner'))
    copyFileSync('public/user-guide.html', join(stage, guideTitle + '.html'))
    env.MYGO_DESKTOP_STAGE = stage
  }
  // Builds with staged files must return here for cleanup.
  if (!stage && process.platform !== 'win32' && process.execve) process.execve(bin, [bin, ...args], env)
  const child = spawnSync(bin, args, { env, stdio: 'inherit' })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
  if (portable && child.status === 0) {
    const arch = platform.split('/')[1] ?? (process.arch === 'x64' ? 'amd64' : process.arch)
    const image = spawnSync(process.execPath, ['scripts/package-desktop.mjs', arch], { stdio: 'inherit' })
    if (image.error) throw image.error
    process.exitCode = image.status ?? 1
  }
  if (windows && child.status === 0 && (platform === 'windows/amd64' || (platform === 'win32' && process.arch === 'x64'))) {
    const archive = spawnSync('go', ['run', 'scripts/package-windows.go', 'build/windows-amd64', stage], { stdio: 'inherit' })
    if (archive.error) throw archive.error
    process.exitCode = archive.status ?? 1
  }
} finally {
  if (stage) rmSync(stage, { recursive: true, force: true })
}
