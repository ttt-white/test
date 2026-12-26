import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

// go run maps all non-zero application exit codes to 1. Build through the Go
// cache and invoke the executable directly so agents receive the real code.
mkdirSync('.mygo/agent', { recursive: true })
const executable = resolve('.mygo/agent/workbench')
const build = spawnSync('go', ['build', '-o', executable, '.'], { stdio: ['ignore', 'ignore', 'inherit'] })
if (build.status !== 0) process.exit(2)
const args = ['agent', ...process.argv.slice(2)]
if (process.execve) process.execve(executable, [executable, ...args], { ...process.env })
else process.exitCode = spawnSync(executable, args, { stdio: 'inherit' }).status ?? 2
