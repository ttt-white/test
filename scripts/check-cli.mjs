// Exercise the real Node launcher and local RPC service in a disposable
// workspace. Both targets are loopback. No model, account or public site.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const home = await mkdtemp(join(tmpdir(), 'wb-cli-'))
const run = promisify(execFile)
let visits = 0
const server = createServer((req, res) => {
  if (req.url === '/orders') visits++
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end('<title>Orders</title><main>ready</main>')
})
async function cli(expected, ...args) {
  const opts = {
    cwd: join(import.meta.dirname, '..'),
    timeout: 120000,
    env: { ...process.env, MIDSCENE_WORKBENCH_HOME: home, MIDSCENE_MODEL_API_KEY: '' },
  }
  const result = await run(process.execPath, ['scripts/e2e.mjs', ...args], opts)
    .then((r) => ({ ...r, code: 0 }))
    .catch((err) => err)
  assert.equal(result.code, expected, String(result.stdout) + '\n' + result.stderr)
  return result.stdout
}
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:1'
  const cases = ['pass', 'fail'].map((id) => ({
    id,
    mode: 'script',
    url: origin + '/orders',
    name: 'Private ' + id,
    script: id === 'pass' ? "await expect(page).toHaveTitle('Orders')" : "throw Error('Private error')",
  }))
  const suites = cases.map((row) => ({
    id: 'suite-' + row.id,
    name: '订单 ' + row.id,
    caseIDs: [row.id],
    browser: 'headless',
    workers: 1,
    environmentID: 'qa',
  }))
  const environments = [
    { id: 'qa', name: '本地环境', mappings: [{ from: origin, to: 'http://127.0.0.1:' + server.address().port }] },
  ]
  await writeFile(
    join(home, 'workspace.json'),
    JSON.stringify({ video: 'off', projects: [], selected: 'env', providers: [], cases, suites, environments }),
  )
  assert.match(await cli(0, '--list'), /订单 pass/)
  await cli(2, '--suite', 'missing')
  await cli(2, '--suite', 'suite-pass', '--environment', 'missing')
  assert.equal(visits, 0)
  for (const [index, suite] of suites.entries()) {
    const out = join(home, '测试 报告', suite.id)
    await cli(
      index,
      '--suite',
      index ? suite.id : suite.name,
      ...(index ? [] : ['--environment', '本地环境']),
      '--output-dir',
      out,
    )
    const json = await readFile(join(out, 'summary.json'), 'utf8')
    const xml = await readFile(join(out, 'junit.xml'), 'utf8')
    assert.doesNotMatch(json, /Private|127\.0\.0\.1/)
    assert.equal(JSON.parse(json).结果[index ? '失败' : '通过'], 1)
    assert.match(xml, /tests="1"/)
    assert.equal(xml.includes('<failure '), !!index)
    assert.equal(visits, index + 1)
  }
  console.log('PASS CLI suite, environment, exit codes 0/1/2, JUnit and redacted JSON')
} finally {
  server.closeAllConnections()
  server.close()
  await rm(home, { recursive: true, force: true, maxRetries: 4 })
}
