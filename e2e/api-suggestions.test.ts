import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newAPI } from '../src/lib/api.ts'
import { importDiff, responseSuggestions } from '../src/lib/apiSuggestions.ts'
import type { APIDocument, TestCase } from '../src/mygo.ts'

await test('OpenAPI sync distinguishes incompatible bodies, ambiguous matches and retained fields', () => {
  const request = {
    ...newAPI(),
    method: 'POST',
    document: '订单',
    bodyKind: 'multipart',
    form: [{ name: 'photo', file: true, value: '', required: true }],
  }
  const doc: APIDocument = {
    title: '订单',
    version: '3.0.3',
    baseURL: 'https://ORDERS.example:443/',
    operations: [{ tag: '', name: '提交', path: '/submit', request }],
  }
  const c: TestCase = {
    id: 'one',
    name: '提交',
    mode: 'api',
    steps: '',
    expected: '',
    script: '',
    egoScript: '',
    yaml: '',
    url: 'https://orders.example/submit',
    api: request,
  }
  const edit = (patch: Partial<NonNullable<TestCase['api']>>) =>
    importDiff(doc, '', [], [{ ...c, api: { ...request, ...patch } }]).rows[0]!
  assert.equal(edit({}).tag, '已有')
  assert.match(edit({ form: [] }).tag, /表单变更/)
  assert.match(edit({ form: [{ ...request.form[0]!, required: false }] }).tag, /表单变更/)
  assert.match(edit({ bodyKind: 'json' }).tag, /格式不同/)
  assert.match(edit({ form: [{ name: 'photo', value: 'manual' }] }).tag, /不兼容/)
  assert.match(edit({ document: '其他' }).tag, /来源文档不同/)
  assert.equal(edit({ checkContract: true }).asserted, false)
  const diff = importDiff(
    doc,
    '',
    [],
    [
      c,
      { ...c, id: 'two', api: { ...request, assertions: [{ kind: 'exists', path: 'order', value: '' }] } },
      { ...c, id: 'removed', url: c.url + '/old' },
    ],
  )
  assert.match(diff.rows[0]!.tag, /多条用例/)
  assert.equal(diff.rows[0]!.asserted, true)
  assert.deepEqual(
    diff.removed.map((v) => v.id),
    ['removed'],
  )
})

await test('debug suggestions use field types, ignore secret fields and retain neither business values nor error bodies', () => {
  const checks = responseSuggestions(
    '{"data":[{"id":1234567890123456789,"state":"internal-value","token":"hidden","password":"value"}],"credential":{},"items":[]}',
  )
  assert.deepEqual(
    checks.map((c) => [c.path, c.value]),
    [
      ['$', 'object'],
      ['data', 'array'],
      ['data[0]', 'object'],
      ['data[0].id', 'number'],
      ['data[0].state', 'string'],
      ['items', 'array'],
    ],
  )
  assert.equal(responseSuggestions('<html>Error</html>').length, 0)
  assert.equal(responseSuggestions(' '.repeat(256 * 1024) + '{}').length, 0)
})
