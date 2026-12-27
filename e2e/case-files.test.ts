import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newAPI } from '../src/lib/api.ts'
import { copyCaseBundle, encodeCaseFile, parseCaseFile, selectCaseBundle } from '../src/lib/caseFiles.ts'
import { csvRows } from '../src/lib/data.ts'
import { projectPath } from '../src/lib/projects.ts'
import type { CaseBundle, TestCase, Workspace } from '../src/mygo.ts'

const base: TestCase = {
  id: 'a',
  projectID: 'child',
  name: '下单, "成功"',
  url: 'https://example.invalid/?a=1&a=2#result',
  mode: 'ai',
  steps: '点击 "确认"\r\n{{step:choose}}',
  expected: '查看结果',
  script: '// {{step:open}}\nawait page.title()',
  egoScript: '// {{step:ego}}',
  yaml: '',
}
const source: CaseBundle = {
  projects: [
    { id: 'p', name: '订单/明细', parentID: '' },
    { id: 'child', name: '中文, "回归"', parentID: 'p' },
    { id: 'other', name: 'private-group', parentID: '' },
  ],
  cases: [
    { ...base, hasLogin: true, data: '[{"id":"001","quantity":3,"valid":false}]' },
    { ...base, id: 'b', mode: 'script', name: '=1+1', script: "'use strict'\n// {{step:open}}" },
    {
      ...base,
      id: 'y',
      mode: 'yaml',
      name: '等待',
      yaml: 'tasks:\n  - name: 登录\n    flow:\n      - aiAct: "{{step:choose}}"\n',
    },
    {
      ...base,
      id: 'api',
      projectID: '',
      name: '提交',
      url: 'https://example.invalid/{id}',
      mode: 'api',
      steps: '',
      expected: '',
      script: '',
      egoScript: '',
      api: {
        ...newAPI(),
        method: 'POST',
        auth: 'pending',
        body: '{"id":1234567890123456789}',
        bodyRequired: true,
        requiredFields: ['/id'],
        params: [
          { name: 'id', in: 'path', required: true, value: '' },
          { name: 'tab', in: 'query', value: '中文', disabled: true },
        ],
      },
    },
  ],
  sharedSteps: [
    { id: 'choose', name: '选择', kind: 'ai', body: '选择商品' },
    { id: 'open', name: '浏览器', kind: 'script', body: 'await page.title()' },
    { id: 'ego', name: '快照', kind: 'ego', body: 'await page.snapshot()' },
    { id: 'unused', name: '未使用', kind: 'script', body: 'private-step' },
  ],
}
for (const format of ['json', 'csv'] as const) {
  await test(format + ' transfers all four modes and only the selected dependencies', () => {
    const library = {
      ...source,
      providers: [{ key: 'private-key' }],
      sources: { p: { mode: 'own', folders: [{ path: '/private-repo', alias: 'private-source' }] } },
      cases: source.cases.map((c) => ({
        ...c,
        password: 'private-login',
        ...(c.api ? { api: { ...c.api, debug: 'private-debug' } } : {}),
      })),
    }
    const original = structuredClone(library)
    const text = encodeCaseFile(library, format)
    assert.doesNotMatch(text, /private-|hasLogin|providers/)
    if (format === 'csv') {
      assert.ok(text.startsWith('\uFEFF'))
      assert.equal(csvRows(text)[1]?.['用例名称'], "'=1+1")
    }
    const file = parseCaseFile(text, format)
    assert.equal(file.cases.length, 4)
    assert.equal(file.sharedSteps.length, 3)
    assert.equal(file.projects.length, 2)
    for (const [i, c] of file.cases.entries()) {
      const saved = source.cases[i]!
      const { id: _id, projectID: _group, hasLogin: _login, ...expected } = saved
      const { id: _new, projectID: _dest, ...actual } = c
      assert.deepEqual(actual, expected)
      assert.deepEqual(
        projectPath(file.projects, c.projectID || '').map((p) => p.name),
        saved.projectID ? ['订单/明细', '中文, "回归"'] : [],
      )
    }
    const selection = selectCaseBundle(file, [file.cases[3]!])
    assert.deepEqual(selection.projects, [])
    assert.deepEqual(selection.sharedSteps, [])
    const workspace: Workspace = { ...source, selected: 'env', providers: [], versions: [{ case: base, at: 1, version: 'v' }] }
    const { workspace: next, firstID } = copyCaseBundle(workspace, file, null)
    const first = next.cases[source.cases.length]!
    assert.equal(first.id, firstID)
    assert.notEqual(first.id, base.id)
    assert.ok(!first.hasLogin)
    assert.deepEqual(
      projectPath(next.projects, first.projectID!).map((p) => p.name),
      ['导入用例', '订单/明细', '中文, "回归"'],
    )
    assert.equal(next.versions?.length, 1)
    assert.equal(next.sharedSteps.length, 7)
    const step = next.sharedSteps.find((s) => s.name === '选择 (2)')!
    assert.ok(first.steps.includes('{{step:' + step.id + '}}'))
    assert.ok(next.cases.at(-2)!.yaml.includes('{{step:' + step.id + '}}'))
    assert.deepEqual(next.cases.slice(0, source.cases.length), source.cases)
    assert.equal(copyCaseBundle(next, selection, 'child').workspace.cases.at(-1)?.projectID, 'child')
    assert.throws(() => copyCaseBundle(next, selection, 'missing'))
    assert.deepEqual(library, original)
  })
}

await test('minimal files, Chinese and English columns, escaped and multiline CSV values', () => {
  const data = { name: '新增', url: 'https://example.invalid', steps: '点击, "提交"\n刷新', expected: '成功' }
  const plain = parseCaseFile('\uFEFF' + JSON.stringify([data]), 'json').cases[0]!
  assert.equal(plain.mode, 'ai')
  for (const headers of ['用例名称,目标网址,操作步骤,预期结果', 'name,url,steps,expected']) {
    const file = parseCaseFile(headers + '\r\n新增,https://example.invalid,"点击, ""提交""\n刷新",成功', 'csv')
    assert.deepEqual(file.cases[0], plain)
  }
  for (const name of ['@example', '+text', '-1', "'abc", "'=abc", "''text", '＝中文', '普通名称']) {
    const csv = encodeCaseFile({ ...source, cases: [{ ...base, name }] }, 'csv')
    assert.equal(parseCaseFile(csv, 'csv').cases[0]?.name, name)
  }
})

await test('an empty library can import an ego-only script and YAML with an embedded URL, then import again', () => {
  const url = 'https://example.invalid/'
  const rows = [
    { name: '快照', mode: 'script', url, egoScript: 'await page.snapshot()' },
    { name: '等待', mode: 'yaml', yaml: 'web:\n  url: ' + url + '\ntasks:\n  - flow:\n      - sleep: 500\n' },
  ]
  const bundle = parseCaseFile(JSON.stringify(rows), 'json')
  const empty: Workspace = { providers: [], selected: 'env', cases: [], projects: [] }
  const first = copyCaseBundle(empty, bundle, null).workspace
  assert.equal(first.cases[0]?.egoScript, rows[0]?.egoScript)
  assert.equal(first.cases[1]?.url, url)
  const again = copyCaseBundle(first, bundle, null).workspace
  assert.deepEqual(
    again.projects.map((p) => p.name),
    ['导入用例', '导入用例 (2)'],
  )
  assert.equal(new Set(again.cases.map((c) => c.id)).size, 4)
  assert.equal(empty.cases.length, 0)
})

await test('CSV size includes repeated references and counts UTF-8 bytes', () => {
  const bundle = {
    ...source,
    cases: Array.from({ length: 48 }, (_, index) => ({ ...base, id: String(index) })),
    sharedSteps: source.sharedSteps.map((s) => (s.id === 'choose' ? { ...s, body: '中'.repeat(256 * 1024) } : s)),
  }
  assert.ok(encodeCaseFile(bundle, 'json').length < 1024 * 1024)
  assert.throws(() => encodeCaseFile(bundle, 'csv'), /超过 32 MB/)
})

await test('invalid files, late invalid rows and unresolved references cannot be imported', () => {
  const valid = { name: '新增', url: 'https://example.invalid', steps: '查看', expected: '成功' }
  for (const bad of [
    { steps: 42 },
    { url: 'file:///local' },
    { url: 'https://user:password@example.invalid' },
    { name: ' ' },
    { mode: 'script' },
    { mode: 'missing' },
    { mode: 'api', api: { method: 'GET', params: [null] } },
    { mode: 'api', api: { ...newAPI(), params: [{ in: 'header', name: 'Authorization', value: 'secret' }] } },
    { mode: 'yaml', yaml: 'tasks: [' },
    { data: '[{}]' },
  ]) {
    assert.throws(() => parseCaseFile(JSON.stringify([valid, { ...valid, ...bad }]), 'json'), /第 2 条用例/)
  }
  for (const text of ['', '{}', '[]', 'null', '{bad', '{"format":"midscene-workbench-assets/1"}', '{"openapi":"3.1.0"}'])
    assert.throws(() => parseCaseFile(text, 'json'))
  const file = JSON.parse(encodeCaseFile(source, 'json')) as CaseBundle
  for (const patch of [
    { cases: [base, base] },
    { sharedSteps: [] },
    { sharedSteps: file.sharedSteps.map((s) => ({ ...s, kind: 'ego' })) },
    { projects: [...file.projects, { id: 'duplicate', parentID: '', name: ' 订单/明细 ' }] },
    { projects: [{ id: 'child', parentID: 'child', name: '循环' }] },
    { format: 'midscene-workbench-cases/2' },
  ]) {
    assert.throws(() => parseCaseFile(JSON.stringify({ ...file, ...patch }), 'json'))
  }
  for (const csv of [
    'name,name\n1,2',
    '用例名称,目标网址\n无网址',
    'name,用例名称\na,a',
    'name,sharedSteps\na,bad',
    '名称,网址\na,b',
  ])
    assert.throws(() => parseCaseFile(csv, 'csv'))
})
