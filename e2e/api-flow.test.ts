import assert from 'node:assert/strict'
import test from 'node:test'
import { flowCollector } from './api-flow.ts'

const site = 'https://store.example.invalid'
const backend = 'https://orders.example.invalid'

await test('only authorized app fetch/XHR calls leave the worker, without parameter values', () => {
  const flow = flowCollector(site + '/start', [backend])
  for (const path of [
    '/login',
    '/auth/callback',
    '/upload.js',
    '/icon.svg',
    '//invalid',
    '/orders?api_key=ignored',
    '/orders?token=bad',
    '/session',
    '/orders?a%20b=1',
    '/reset-password',
  ]) {
    flow.start(0, 'fetch', 'GET', site + path, false)
  }
  flow.start(1, 'XHR', 'GET', 'https://unrelated.example.invalid/api', false)
  flow.start(2, 'XHR', 'GET', 'https://user@store.example.invalid/orders', false)
  flow.start(3, 'Image', 'GET', site + '/api', false)
  flow.start(4, 'Fetch', 'CONNECT', site + '/api', false)
  assert.equal(flow.traffic.calls.length, 0)
  flow.start(5, 'Fetch', 'POST', backend + '/v1/users/32589/orders/1a43b5?Filter=private&Filter=more', true, 11)
  flow.start(6, 'xhr', 'GET', site + '/teams/%E8%AE%A2%E5%8D%95/550e8400-e29b-41d4-a716-446655440000', false, 15)
  flow.start(7, 'xhr', 'GET', site + '/teams/%E8%AE%A2%E5%8D%95/550e8400-e29b-41d4-a716-446655440000', false, 17)
  flow.finish(7, 0, 23)
  flow.finish(6, 201, 24)
  flow.finish(5, 202, 50)
  assert.deepEqual(
    flow.traffic.calls.map((c) => [c.origin, c.path, c.query, c.status, c.elapsed, c.failed, c.body]),
    [
      [backend, '/v1/users/{param1}/orders/{param2}', ['Filter', 'Filter'], 202, 39, false, true],
      [undefined, '/teams/{param1}/{param2}', [], 201, 9, false, false],
      [undefined, '/teams/{param1}/{param2}', [], 0, 6, true, false],
    ],
  )
  assert.doesNotMatch(JSON.stringify(flow.traffic), /private|more|32589|1a43b5|550e8400/)
})

await test('every allowed method is supported and incomplete sequences are flagged', () => {
  const flow = flowCollector(site)
  const methods = ['GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT', 'DELETE']
  for (let i = 0; i < 200; i++) flow.start(i, 'fetch', methods[i % methods.length]!, site + '/api', false)
  assert.deepEqual([...new Set(flow.traffic.calls.map((c) => c.method))], methods)
  assert.equal(flow.traffic.truncated, false)
  flow.start(200, 'fetch', 'GET', site + '/api', false)
  assert.equal(flow.traffic.calls.length, 200)
  assert.equal(flow.traffic.truncated, true)
})
