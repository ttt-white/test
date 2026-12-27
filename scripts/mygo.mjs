import { binaryPath } from 'mygo-cli'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { prepareRunner } from './package-runner.mjs'
import { guideTitle } from '../src/brand.ts'

const bin = binaryPath()
const args = process.argv.slice(2)
const env = { ...process.env }

// Before the first commit Go cannot read a revision for build metadata.
if (existsSync('.git') && spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { stdio: 'ignore' }).status === 1) {
  const flags = spawnSync('go', ['env', 'GOFLAGS'], { encoding: 'utf8' })
  if (flags.status === 0 && !flags.stdout.includes('-buildvcs')) {
    env.GOFLAGS = `${flags.stdout.trim()} -buildvcs=false`.trim()
  }
}

// Use the same source list for the installer and portable copies.
// Stage a fresh directory for each Windows build, including cross-builds.
const platform = args.join(' ').match(/(?:^| )--?platform[= ]([^ ]+)/)?.[1] ?? process.platform
const windows = args[0] === 'build' && /^(?:windows|win32)(?:\/|$)/.test(platform)
delete env.MYGO_WINDOWS_STAGE
let stage
try {
  if (windows) {
    mkdirSync('.mygo', { recursive: true })
    stage = mkdtempSync(resolve('.mygo', 'windows-'))
    prepareRunner(join(stage, 'runner'))
    copyFileSync('public/user-guide.html', join(stage, guideTitle + '.html'))
    env.MYGO_WINDOWS_STAGE = stage
  }
  // Builds with staged files must return here for cleanup.
  if (!stage && process.platform !== 'win32' && process.execve) process.execve(bin, [bin, ...args], env)
  const child = spawnSync(bin, args, { env, stdio: 'inherit' })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
  if (windows && child.status === 0 && (platform === 'windows/amd64' || (platform === 'win32' && process.arch === 'x64'))) {
    const archive = spawnSync('go', ['run', 'scripts/package-windows.go', 'build/windows-amd64', stage], { stdio: 'inherit' })
    if (archive.error) throw archive.error
    process.exitCode = archive.status ?? 1
  }
} finally {
  if (stage) rmSync(stage, { recursive: true, force: true })
}
