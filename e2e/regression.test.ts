import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { csvRows, testRows } from '../src/lib/data.ts'
import { batchResults, evidenceOffset, failedStep, separateCaseError } from '../src/lib/evidence.ts'
import type { CaseResult } from '../src/mygo.ts'
import { failureKind } from './failures.ts'
import { parseYaml, resolvedYaml, runYamlSteps } from './yaml.ts'

await test('business status codes do not imply model failures', () => {
  for (const code of [401, 403, 429]) {
    assert.equal(failureKind('assertion', 'Expected: 200 Received: ' + code), '断言')
    assert.equal(failureKind('script', String(code)), '脚本')
    assert.equal(failureKind('navigation', '页面返回 HTTP ' + code), '页面加载')
    assert.equal(failureKind('ai', 'Error: ' + code + ' response'), '模型')
    assert.equal(failureKind('ai-assertion', '期望业务状态为 ' + code), '断言')
    assert.equal(failureKind('login', 'HTTP ' + code), '登录')
  }
  assert.equal(failureKind('ai-assertion', 'expected model field to be 403'), '断言')
  assert.equal(failureKind('unknown', '429'), '')
  assert.equal(failureKind('browser', 'locator.click: Timeout'), '定位')
})
await test('failure recording uses the failed step end and ignores screenshots', () => {
  const result: CaseResult = {
    id: 'test',
    name: 'test',
    mode: 'script',
    started: 500,
    status: 'failed',
    duration: 15000,
    error: 'failed',
    video: 'webm',
    videoStarted: 1000,
    generated: false,
    screenshot: true,
    failedStep: 2,
    steps: [
      { at: 1000, text: 'start', status: 'passed' },
      { at: 8000, duration: 2500, text: 'failed', status: 'failed' },
      { at: 12000, text: 'capture', status: 'passed' },
    ],
  }
  assert.equal(evidenceOffset(result), 6.5)
  assert.equal(evidenceOffset({ ...result, videoStarted: 10500 }), 0)
  assert.equal(evidenceOffset({ ...result, videoStarted: 0 }), 6.5)
  assert.equal(failedStep({ ...result, failedStep: 3 }), undefined)
  assert.equal(failedStep({ ...result, failedStep: 0 }), undefined)
  assert.equal(failedStep({ ...result, status: 'passed' }), undefined)
  assert.equal(failedStep({ ...result, steps: [{ at: 1000, text: 'legacy' }] }), undefined)
  assert.equal(separateCaseError(result), true)
  const same = { ...result, steps: result.steps.map((s, i) => (i === 1 ? { ...s, error: result.error } : s)) }
  assert.equal(separateCaseError(same), false)
  assert.equal(separateCaseError({ ...same, failedStep: 0 }), true)
  assert.equal(separateCaseError({ ...same, error: 'different error' }), true)
})
await test('data imports preserve quoted values, reject malformed tables and non scalar values', () => {
  assert.deepEqual(csvRows('\uFEFFname,code\r\n"a,b",001\r\n"x""y\nline",002\r\n'), [
    { name: 'a,b', code: '001' },
    { name: 'x"y\nline', code: '002' },
  ])
  for (const invalid of ['a,a\n1,2', 'a,b\n1', 'a\n"', 'a\n"a"x', 'a,\n1,2']) assert.throws(() => csvRows(invalid))
  for (const invalid of ['[]', '[[]]', '[{}]', '[{"x":null}]', '[{"x":{"a":1}}]', '[{"x":1e900}]'])
    assert.throws(() => testRows(invalid))
  assert.deepEqual(testRows('[{"first":false,"n":42}]'), [{ first: false, n: 42 }])
})
await test('YAML data stays scalar and ordinary actions are recorded individually', async () => {
  const yaml = 'tasks: [{name: "demo", flow: [{aiAct: "填写 {{data.name}}"},{sleep: 5}]}]'
  const raw = JSON.stringify({ name: 'x\n- javascript: fail()' })
  const result = resolvedYaml(yaml, raw)
  assert.equal(result.steps, 2)
  assert.equal(result.tasks[0].flow[0].aiAct, '填写 x\n- javascript: fail()')
  assert.throws(() => resolvedYaml(yaml, '{}'))
  assert.throws(() => resolvedYaml(yaml, JSON.stringify({ name: '$' + '{SECRET}' })))
  assert.throws(() => resolvedYaml('tasks: [{flow: [{javascript: "{{data.name}}"}]}]', raw))
  const steps: string[] = []
  await runYamlSteps(
    yaml,
    raw,
    async (title, run) => {
      steps.push(title)
      await run()
    },
    async (source) => {
      assert.equal(parseYaml(source).steps, 1)
    },
  )
  assert.deepEqual(steps, ['YAML · demo · 第 1 步 · aiAct', 'YAML · demo · 第 2 步 · sleep'])
  await runYamlSteps(
    yaml.replace('flow:', 'continueOnError: true, flow:'),
    raw,
    async (title, run) => {
      steps.push(title)
      await run()
    },
    async (source) => {
      assert.equal(parseYaml(source).steps, 2)
    },
  )
  assert.equal(steps.length, 3)
})

await test('pixel difference marks only out-of-tolerance pixels and preserves baseline', async () => {
  const { highlightChanges } = await import('../src/lib/difference.ts')
  const frame = new Uint8ClampedArray([255, 10, 0, 255, 8, 15, 2, 255, 0, 0, 0, 255])
  const base = new Uint8ClampedArray([255, 26, 0, 255, 8, 15, 19, 255, 0, 0, 0, 235])
  const original = base.slice()
  assert.equal(highlightChanges(frame, base, 16), 2)
  assert.deepEqual(Array.from(frame.slice(4)), [246, 43, 97, 255, 246, 43, 97, 255])
  assert.equal(frame[0], frame[1])
  assert.deepEqual(base, original)
  assert.equal(highlightChanges(base.slice(), base, 0), 0)
  assert.throws(() => highlightChanges(frame, base.slice(1), 0))
})

await test('invalid saved data stays editable and YAML preserves navigation and step boundaries', async () => {
  const { rowCount, editableRows } = await import('../src/lib/data.ts')
  const { appendYamlStep, fromSteps } = await import('./yaml.ts')
  assert.equal(rowCount('{bad'), 0)
  assert.equal(editableRows('{bad'), '{bad')
  assert.equal(rowCount(), 1)
  const marker = '{{step:stable}}'
  const inline = 'web: {url: "https://example.org/x?y=12#z"}\ntasks: [{flow: [{sleep: 8}]}]'
  const appended = appendYamlStep(inline, marker)
  assert.ok(appended.includes('- aiAct: "' + marker + '"'))
  assert.equal(resolvedYaml(appended, '{"x":1}').url, 'https://example.org/x?y=12#z')
  assert.equal(parseYaml(appended).steps, 2)
  const block = 'tasks:\n  - flow:\n      - sleep: 100 # note\n'
  assert.equal(appendYamlStep(block, marker), block + '      - aiAct: "' + marker + '"\n')
  assert.ok(fromSteps({ name: 'n', steps: marker, expected: '' }).includes('- aiAct: "' + marker + '"'))
  assert.throws(() => appendYamlStep('bad yaml', marker))
})

await test('visual editing keeps simple AI steps and preserves complex YAML actions', async () => {
  const { readFlow, writeFlow, operationOf } = await import('../src/lib/flow.ts')
  const ai = {
    id: 'one',
    name: 'case',
    mode: 'ai',
    url: 'https://example.org',
    steps: 'one\ntwo',
    expected: 'three',
    yaml: '',
    script: '',
    egoScript: '',
  }
  const plan = readFlow(ai)
  assert.deepEqual(writeFlow(ai, plan), ai)
  plan.tasks[0].flow.splice(1, 0, { sleep: 125 })
  const asYaml = writeFlow(ai, plan)
  assert.equal(asYaml.mode, 'yaml')
  assert.equal(parseYaml(asYaml.yaml).steps, 4)
  plan.tasks[0].flow.splice(1, 1, { sleep: 0 })
  assert.throws(() => writeFlow(ai, plan))
  const draft = {
    ...ai,
    mode: 'yaml',
    yaml: 'web: {url: "https://example.org/q?x=3"}\ntasks: [{name: "original",continueOnError: true,flow: [{sleep: 1},{javascript: "return 5"}]}]',
  }
  const complex = readFlow(draft)
  assert.equal(operationOf(complex.tasks[0].flow[1]), undefined)
  complex.tasks[0].flow.reverse()
  const result = parseYaml(writeFlow(draft, complex).yaml)
  assert.equal(result.url, 'https://example.org/q?x=3')
  assert(result.tasks[0].continueOnError)
  assert.equal(result.tasks[0].flow[0].javascript, 'return 5')
})

await test('status of a data-driven case reflects the entire active batch', () => {
  const cases = ['passed', 'running', 'pending', 'failed', 'passed'].map(
    (status, i) => ({ id: 'case~' + i, baseID: 'case', status }) as CaseResult,
  )
  assert.equal(batchResults(cases.slice(0, 3)).get('case')?.status, 'running')
  assert.equal(batchResults(cases).get('case')?.id, 'case~3')
  assert.equal(batchResults(cases.reverse()).get('case')?.status, 'failed')
})

await test('long business identifiers must be strings and remain distinct', () => {
  for (const raw of ['1234567890123456789', '1234567890123456790', '-9007199254740992', '9.1e18'])
    assert.throws(() => testRows('[{"id":' + raw + '}]'), /安全整数/)
  const values = testRows('[{"id":"1234567890123456789"},{"id":"1234567890123456790"},{"id":9007199254740991}]')
  assert.notDeepEqual(values[0], values[1])
})
