// Both the NSIS / ZIP and macOS bundle ship this same allowlist. Never
// walk the checkout or bundle the developer's node_modules or workspace.
import assert from 'node:assert/strict'
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const repo = resolve(import.meta.dirname, '..')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
function copy(src, dest) {
  assert(lstatSync(src).isFile(), '只能打包普通文件 ' + src)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(src, dest)
}
export function prepareRunner(root) {
  // Copy just the runner source, excluding manual or user-created test files.
  const files =
    'agent.ts api-flow.ts capture.mjs cases.spec.ts draft.ts ego-runtime.mjs ego-video.ts ego.spec.ts ego.ts environment.mjs failures.ts families.json login.ts manual-recorder.mjs menu-visibility.ts native-select.ts page-checks.ts playwright.config.ts record.ts replay.mjs reporter.ts runtime-check.mjs runtime-loader.mjs scheduled.ts scroll.ts settings.ts smoke.spec.ts todo.ts verify.mjs yaml-check.mjs yaml.ts'.split(
      ' ',
    )
  for (const name of files) copy(join(repo, 'e2e', name), join(root, 'e2e', name))
  const manifest = json(join(repo, 'runtime', 'manifest.json'))
  const project = json(join(repo, 'package.json'))
  assert.equal(manifest.schema, 1)
  assert.equal(project.engines.node, '>=' + manifest.node + '.0.0')
  for (const dep of ['playwright', '@playwright/test'])
    assert.equal(project.devDependencies[dep], manifest.playwright, dep + ' 与发布清单不一致')
  copy(join(repo, 'runtime', 'manifest.json'), join(root, 'runtime', 'manifest.json'))
  for (const component of ['base', 'midscene']) {
    const source = join(repo, 'runtime', component)
    const { dependencies } = json(join(source, 'package.json'))
    const lock = json(join(source, 'package-lock.json'))
    assert.equal(lock.lockfileVersion, 3)
    assert.deepEqual(lock.packages[''].dependencies, dependencies, component + ' 的锁文件未同步')
    if (component === 'base') assert.equal(dependencies['js-yaml'] + '-' + dependencies.dotenv, manifest.base)
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path) continue
      assert(
        !/(?:^|\/)node_modules\/(?:@playwright\/test|playwright|playwright-core)$/.test(path),
        '执行组件不能引入另一套 Playwright',
      )
      assert(
        entry.integrity && entry.resolved?.startsWith('https://registry.npmjs.org/'),
        '组件需要带完整性校验的 npm 锁定来源 ' + path,
      )
    }
    for (const [name, version] of Object.entries(dependencies)) {
      assert.equal(lock.packages['node_modules/' + name].version, version)
      if (component === 'midscene') assert.equal(version, manifest.midscene)
      if ((project.devDependencies[name] ?? project.dependencies[name]) !== version) throw Error(name + ' 版本清单与项目不一致')
    }
    for (const name of ['package.json', 'package-lock.json']) copy(join(source, name), join(root, 'runtime', component, name))
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'test-local-runner', private: true, type: 'module' }))
}
