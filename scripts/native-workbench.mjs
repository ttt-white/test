// Both the functional checks and performance samples use the shipped service,
// a test-only MyGo window and a private workspace. Never attach to a user session.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const repo = resolve(import.meta.dirname, '..')
export async function nativeWindow(cwd) {
  const native = join(cwd, 'native-window-test')
  await run('go', ['test', '-c', '-tags', 'workbench_native_test,mygo_noinspector', '-o', native, './backend'], { cwd: repo })
  return async (env, sample = '') => {
    const { stdout } = await run(native, [], {
      cwd: repo,
      env: { ...env, WORKBENCH_VERIFY_HOME: env.MIDSCENE_WORKBENCH_HOME, WORKBENCH_NATIVE_SAMPLE: sample },
      timeout: 50000,
    })
    assert.match(stdout, /PASS native MyGo window/)
    const line = stdout.split('\n').find((text) => text.startsWith('METRICS '))
    if (line) return JSON.parse(line.slice(8))
  }
}
export async function withService(exe, env, action) {
  const socket = join(env.MIDSCENE_WORKBENCH_HOME, 'service.sock')
  assert(!existsSync(socket), '测试目录已存在其他服务')
  const service = spawn(exe, ['workbench-service'], { cwd: env.HOME, env, stdio: ['ignore', 'ignore', 'inherit'] })
  const stopped = once(service, 'exit')
  try {
    for (let i = 0; i < 200 && !existsSync(socket) && service.exitCode === null; i++) await pause(50)
    assert(existsSync(socket), '临时服务启动失败')
    return await action()
  } finally {
    if (service.exitCode === null) service.kill('SIGTERM')
    await stopped
  }
}
