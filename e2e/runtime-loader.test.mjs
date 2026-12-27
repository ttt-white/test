import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

test('portable runner loads Playwright and Midscene outside the project on the selected Node', (t) => {
  // The app bundle has no node_modules of its own. Running the probe in the
  // checkout would let the normal resolver mask a broken require() hook.
  const cwd = mkdtempSync(join(tmpdir(), 'runner with spaces '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const file of ['runtime-loader.mjs', 'runtime-check.mjs']) copyFileSync(join(import.meta.dirname, file), join(cwd, file))
  const project = resolve(import.meta.dirname, '..')
  const playwright = realpathSync(join(project, 'node_modules/playwright'))
  function probe(feature, sdk = '', pw = playwright) {
    return execFileSync(process.execPath, ['--import', './runtime-loader.mjs', 'runtime-check.mjs', feature], {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: cwd, WB_BASE_ROOT: '', WB_SDK_ROOT: sdk, WB_PLAYWRIGHT_ROOT: pw },
    })
  }
  assert.equal(typeof JSON.parse(probe('playwright')).chromium.ready, 'boolean')
  probe('midscene', project, '')
  probe('midscene', project)
})
