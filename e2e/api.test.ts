import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiPending, apiPreviewURL, apiSaveIssue, formatJSON, newAPI, syncPaths } from '../src/lib/api.ts'
import { projectTree, sectionLibrary } from '../src/lib/projects.ts'
import type { APIRequest, TestCase } from '../src/mygo'

function fixture(patch: Partial<APIRequest> = {}, url = 'https://example.invalid/orders'): TestCase {
  return {
    id: 'a',
    name: '订单',
    mode: 'api',
    url,
    steps: '',
    expected: '',
    script: '',
    egoScript: '',
    yaml: '',
    api: { ...newAPI(), ...patch },
  }
}

await test('Web and API menus split shared projects without losing parents, ungrouped rows or new empty groups', () => {
  const projects = [
    { id: 'root', name: '业务', parentID: '' },
    { id: 'web', name: '网页', parentID: 'root' },
    { id: 'api', name: '订单', parentID: 'root' },
    { id: 'both', name: '共享', parentID: 'root' },
    { id: 'empty', name: '新分组', parentID: '' },
  ]
  const cases = [
    { ...fixture(), id: 'one', projectID: 'api' },
    { ...fixture(), id: 'two', projectID: 'web', mode: 'script' },
    { ...fixture(), id: 'three', projectID: 'both', mode: 'yaml' },
    { ...fixture(), id: 'four', projectID: 'both' },
    { ...fixture(), id: 'five', mode: 'ai' },
    { ...fixture(), id: 'six' },
  ]
  const web = sectionLibrary(projects, cases, 'cases')
  const api = sectionLibrary(projects, cases, 'api')
  assert.deepEqual(
    web.projects.map((p) => p.id),
    ['root', 'web', 'both', 'empty'],
  )
  assert.deepEqual(
    api.projects.map((p) => p.id),
    ['root', 'api', 'both', 'empty'],
  )
  assert.deepEqual(projectTree(web.projects, web.cases).ids, ['two', 'three', 'five'])
  assert.deepEqual(projectTree(api.projects, api.cases).ids, ['one', 'four', 'six'])
  assert.deepEqual(projectTree(api.projects, api.cases, '共享').ids, ['four'])
})

await test('API path placeholders, query repeats and multiword project search', () => {
  const url = 'https://example.invalid/orders/{id}/copy/{id}?sort=desc'
  const request = syncPaths(newAPI(), url)
  assert.equal(request.params.length, 1)
  assert.ok(apiPending(fixture(request, url)))
  request.params[0]!.value = 'abc/123'
  request.params.push(
    { in: 'query', name: 'lang', value: '中 文' },
    { in: 'query', name: 'lang', value: 'a+b' },
    { in: 'query', name: 'skip', value: '1', disabled: true },
  )
  const row = fixture(request, url)
  assert.equal(apiSaveIssue(row), '')
  assert.equal(apiPending(row), '')
  assert.equal(
    apiPreviewURL(url, request),
    'https://example.invalid/orders/abc%2F123/copy/abc%2F123?sort=desc&lang=%E4%B8%AD+%E6%96%87&lang=a%2Bb',
  )
  assert.equal(syncPaths(request, 'https://example.invalid/orders').params.length, 3)
  assert.deepEqual(projectTree([], [row], '订单 get /orders').ids, ['a'])
  assert.deepEqual(projectTree([], [row], 'POST').ids, [])
})
await test('API JSON formatting keeps numbers and escaped content intact', () => {
  const raw = '{"id":1234567890123456789,"items":[0,1.1e+3,"{,} \\"ok\\""],"name":"中 文","empty":{}}'
  const pretty = formatJSON(raw)
  assert.ok(pretty.includes('1234567890123456789'))
  assert.ok(pretty.includes('1.1e+3'))
  assert.ok(pretty.includes('\n'))
  assert.deepEqual(JSON.parse(pretty), JSON.parse(raw))
  assert.equal(formatJSON('{'), '{')
})
await test('API pending checks include required array fields and optional parents', () => {
  const patch = { method: 'POST', bodyRequired: true, requiredFields: ['/items', '/items/~2/item~1id', '/extra/name'] }
  for (const body of ['', '{}', '{"items":[{"item/id":0},{}]}', '{"items":[],"extra":{}}'])
    assert.ok(apiPending(fixture({ ...patch, body })))
  assert.equal(apiPending(fixture({ ...patch, body: '{"items":[{"item/id":false},{"item/id":0}]}' })), '')
  assert.ok(apiPending(fixture({ auth: 'pending' })))
})
await test('API preview rejects invalid assertions, headers, credentials, URLs, and request bodies', () => {
  for (const url of [
    'ftp://example.invalid',
    'https://example.invalid/{',
    'https://example.invalid/?api_key=x',
    'https://user@example.invalid/',
    'https://example.invalid:0/',
    'https://example.invalid/#frag',
  ])
    assert.ok(apiSaveIssue(fixture({}, url)), url)
  for (const name of ['Host', 'Authorization', 'X-API-Key', 'Not Valid', 'Content-Length'])
    assert.ok(apiSaveIssue(fixture({ params: [{ in: 'header', name, value: 'x' }] })), name)
  assert.ok(apiSaveIssue(fixture({ params: [{ in: 'header', name: 'X-Custom', value: 'bad\nheader' }] })))
  assert.ok(apiSaveIssue(fixture({ body: '{}' })))
  assert.ok(apiSaveIssue(fixture({ method: 'POST', body: '{' })))
  for (const [kind, path, value] of [
    ['status', '', '999'],
    ['time', '', '-1'],
    ['exists', 'list[-1]', ''],
    ['equals', 'data.id', ''],
  ] as const) {
    assert.ok(apiSaveIssue(fixture({ assertions: [{ kind, path, value }] })))
    assert.equal(apiSaveIssue(fixture({ assertions: [{ kind, path, value, disabled: true }] })), '')
  }
  for (const path of ['$', '$[0]', '[0].item', '$.data.list[0].id', 'items[0][1]'])
    assert.equal(apiSaveIssue(fixture({ assertions: [{ kind: 'exists', path, value: '' }] })), '', path)
})
