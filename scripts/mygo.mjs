import { binaryPath } from 'mygo-cli'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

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

// Hand the terminal and signals to MyGo directly where Node supports execve.
if (process.platform !== 'win32' && process.execve) {
  process.execve(bin, [bin, ...args], env)
} else {
  const child = spawnSync(bin, args, { env, stdio: 'inherit' })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
}
