import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newAPI } from '../src/lib/api.ts'
import { browserPreview } from '../src/lib/browserPreview.ts'
import { caseConflicts, copyCaseBundle, encodeCaseFile, parseCaseFile } from '../src/lib/caseFiles.ts'
import { references, savePreviewDataset } from '../src/lib/sharedAssets.ts'
import type { CaseBundle, Dataset, TestCase, Workspace } from '../src/mygo.ts'

const dataset: Dataset = { id: 'orders', name: '订单样例', data: '[{"id":"007"}]' }
const c: TestCase = {
  id: 'c',
  name: '网页',
  mode: 'ai',
  url: 'https://example.invalid/',
  steps: '{{step:enter}}',
  expected: '完成',
  script: '',
  egoScript: '',
  yaml: '',
  datasetID: dataset.id,
  data: dataset.data,
}
const api: TestCase = {
  ...c,
  id: 'api',
  name: '接口',
  mode: 'api',
  steps: '',
  expected: '',
  api: { ...newAPI(), dataDriven: true, params: [{ in: 'query', name: 'id', value: '{{data.id}}' }] },
}
const bundle: CaseBundle = {
  cases: [c, api],
  sharedSteps: [{ id: 'enter', kind: 'ai', name: '输入', body: '输入 {{data.id}}' }],
  projects: [],
  datasets: [dataset, { ...dataset, id: 'other', name: 'private-unused' }],
}
const source: Workspace = {
  ...bundle,
  selected: 'env',
  providers: [],
  suites: [{ id: 's', name: '回归', caseIDs: ['c'], browser: 'headless', workers: 1, environmentID: '' }],
  timed: [{ suiteID: 's', frequency: 'daily', at: '12:00', previewKey: 'ignored' }],
}

await test('shared updates are atomic in browser preview, retain versions and reject a stale review', () => {
  const { review } = references(source, dataset)
  assert.deepEqual(review.caseIDs, ['c', 'api'])
  assert.deepEqual(review.suiteIDs, ['s'])
  assert.deepEqual(review.timedIDs, ['s'])
  assert.throws(() => savePreviewDataset(source, { ...dataset, data: '[{"n":1}]' }, review), /缺少数据列 id/)
  const change = { ...dataset, data: '[{"id":"008"}]' }
  const { updated } = savePreviewDataset(source, change, review)
  assert.equal(source.cases[0]!.data, dataset.data)
  assert.ok(updated.cases.every((row) => row.data === change.data))
  assert.equal(updated.versions?.length, 2)
  assert.throws(() => savePreviewDataset(updated, dataset, review), /引用已变更/)
  assert.throws(() => savePreviewDataset({ ...source, timed: [] }, change, review), /引用已变更/)
})
await test('JSON remaps shared datasets locally, CSV snapshots and unrelated definitions stay private', () => {
  const json = encodeCaseFile(bundle, 'json')
  assert.ok(!json.includes('private-unused'))
  const parsed = parseCaseFile(json, 'json')
  assert.deepEqual(parsed.datasets, [dataset])
  const { workspace: copy } = copyCaseBundle(source, parsed, null)
  const imported = copy.datasets!.at(-1)!
  assert.notEqual(imported.id, dataset.id)
  assert.equal(imported.name, '订单样例 (2)')
  assert.ok(copy.cases.slice(2).every((row) => row.datasetID === imported.id && row.data === dataset.data))
  const csv = parseCaseFile(encodeCaseFile(bundle, 'csv'), 'csv')
  assert.ok(csv.cases.every((row) => !row.datasetID && row.data === dataset.data))
  assert.throws(() => parseCaseFile(JSON.stringify({ ...JSON.parse(json), datasets: [] }), 'json'), /共享数据集缺失/)
})

await test('Git JSON is stable across selection order and round trips line endings, typed data and raw API numbers', () => {
  const body = '{\r\n  "id": 1234567890123456789,\n  "active": "{{data.active}}"\n}\n'
  const data = '[{"id":"007","active":true,"n":0}]'
  const source = {
    ...bundle,
    datasets: [{ ...dataset, data }],
    cases: [
      { ...c, data, script: '// 保留\r\n\n// 末尾\n' },
      { ...api, data, api: { ...api.api!, method: 'POST', body } },
    ],
  }
  const content = encodeCaseFile(source, 'git')
  assert.equal(content, encodeCaseFile({ ...source, cases: [...source.cases].reverse() }, 'git'))
  assert.equal(content.match(/"007"/g)?.length, 1)
  assert.ok(content.endsWith('\n'))
  const raw = JSON.parse(content)
  assert.deepEqual(
    raw.cases.map((row: TestCase) => row.id),
    ['api', 'c'],
  )
  assert.deepEqual(raw.cases[1].script, ['// 保留\r', '', '// 末尾', ''])
  assert.equal(raw.cases[0].data, undefined)
  const restored = parseCaseFile(content, 'json')
  assert.equal(restored.cases[0]!.api!.body, body)
  assert.ok(restored.cases.every((row) => row.data === data && row.datasetID === 'orders'))
  assert.equal(content, encodeCaseFile(restored, 'git'))
  raw.cases[1].data = []
  assert.throws(() => parseCaseFile(JSON.stringify(raw), 'json'), /独立数据冲突/)
  delete raw.cases[1].data
  raw.datasets = []
  assert.throws(() => parseCaseFile(JSON.stringify(raw), 'json'), /共享数据集缺失/)
})
await test('case file conflicts respect the destination group, retain every case and strip local file grants', () => {
  const saved = [
    { ...c, projectID: 'p' },
    { ...api, projectID: 'p' },
  ]
  const incoming = [
    { ...api, id: 'a', name: 'new' },
    { ...c, id: 'b' },
    { ...c, name: 'other' },
  ]
  assert.deepEqual(
    [...caseConflicts(saved, incoming, null)],
    [
      ['a', '相同请求方法和地址'],
      ['b', '同类型同名'],
      ['c', '同标识'],
    ],
  )
  assert.deepEqual([...caseConflicts(saved, incoming, 'other')], [['c', '同标识']])
  assert.equal(caseConflicts(saved, incoming, 'p').size, 3)
  const file = {
    ...api,
    api: {
      ...api.api!,
      method: 'POST',
      bodyKind: 'multipart',
      form: [{ name: 'image', file: true, value: '', upload: { id: 'local-grant', name: 'private.txt', bytes: 20 } }],
    },
  }
  for (const format of ['json', 'git', 'csv'] as const) {
    const content = encodeCaseFile({ ...bundle, cases: [file] }, format)
    assert.doesNotMatch(content, /local-grant|private.txt/)
    const parsed = parseCaseFile(content, format)
    assert.equal(parsed.cases[0]!.api?.form?.[0]?.file, true)
    assert.equal(parsed.cases[0]!.api!.form![0]!.upload, undefined)
  }
})

await test('browser previews bind data, expand the exact matrix and reject an unsupported or oversized suite', () => {
  const original = browserPreview(source, { suiteID: 's' })
  assert.equal(original.cases.length, 1)
  assert.equal(original.cases[0]?.profile, undefined)
  assert.equal(browserPreview(source, { caseIDs: ['api'] }).cases[0]?.url, 'https://example.invalid/?id=007')
  const profiles = ['chromium', 'webkit'].map((engine) => ({ engine, color: 'dark', width: 390, height: 844 }))
  const suite = { ...source.suites![0]!, profiles }
  assert.throws(() => browserPreview({ ...source, suites: [suite] }, { suiteID: 's' }), /仅支持未绑定/)
  const script = { ...c, mode: 'script', script: 'void data.id', datasetID: '', data: '[{"id":1},{"id":2}]' }
  const cases = browserPreview({ ...source, cases: [script], suites: [suite] }, { suiteID: 's' }).cases
  assert.deepEqual(
    cases.map((row) => row.profile?.engine),
    ['chromium', 'webkit', 'chromium', 'webkit'],
  )
  assert.equal(new Set(cases.map((row) => row.id)).size, 4)
  const huge = { ...script, data: JSON.stringify(Array(5001).fill({ id: 1 })) }
  assert.throws(() => browserPreview({ ...source, cases: [huge], suites: [suite] }, { suiteID: 's' }), /超过 10000/)
  assert.throws(
    () => browserPreview({ ...source, cases: [{ ...api, datasetID: '', data: '[{"id":1},{"other":2}]' }] }, { caseIDs: ['api'] }),
    /第 2 行缺少数据列/,
  )
  assert.throws(() => browserPreview(source, { suiteID: 'invalid' }), /套件已不存在/)
})
