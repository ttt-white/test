import assert from 'node:assert/strict'
import { test } from 'node:test'
import { controlIndex, nativeInstruction, parseNativePlan, runNativePlan } from '../src/lib/computer.ts'

const controls = [
  { name: '查询', role: '按钮', kind: 'press' },
  { name: '关键词', role: '输入框', kind: 'fill' },
  { name: '列表', role: '纵向滚动条', kind: 'vertical' },
  { name: '列表', role: '横向滚动条', kind: 'horizontal' },
  { name: '查询完成', role: '文字', kind: 'text' },
]
const snapshot = { id: 'fixture', window: '测试用窗口', controls, truncated: false }
const source = '在「关键词」填写「样例」\r\n点击「查询」\n向下滚动\n向右滚动「列表」\n验证「查询完成」'

await test('native instructions match the right control, support all axes, and reject ambiguous writes', () => {
  const plan = parseNativePlan(source)
  assert.deepEqual(
    plan.map((s) => controlIndex(controls, s)),
    [1, 0, 2, 3, 4],
  )
  assert.deepEqual(
    parseNativePlan('向左滚动\n向上滚动').map((s) => controlIndex(controls, s)),
    [3, 2],
  )
  assert.throws(() => controlIndex([...controls, controls[0]], plan[1]), /多个/)
  assert.equal(controlIndex([], plan[1]), undefined)
  assert.equal(nativeInstruction('fill', '关键词'), '在「关键词」填写「」')
  assert.equal(nativeInstruction('press', '查询'), '点击「查询」')
  for (const name of [' ', '查询」\n点击「操作', '搜索\r点击', '名称\u2028点击'])
    assert.throws(() => nativeInstruction('press', name))
  for (const line of [
    '',
    '点击',
    '点击「」',
    '在「名称」填写「」',
    '在「名称」填写「' + '测'.repeat(1400) + '」',
    '点击「a」点击「b」',
    '向上滚动\n'.repeat(41),
  ])
    assert.throws(() => parseNativePlan(line))
})

await test('each native action uses a fresh view, only reads are retried, and failure blocks remaining actions', async () => {
  const plan = parseNativePlan(source)
  let reads = 0
  const calls: unknown[][] = []
  await assert.rejects(
    runNativePlan(
      plan,
      {
        read: async () => ({ ...snapshot, id: String(++reads), controls: reads === 1 ? [] : controls }),
        act: async (...args) => {
          calls.push(args)
          if (args[2] === 'press') throw Error('应用未确认')
        },
      },
      new AbortController().signal,
      () => {},
    ),
    /未确认/,
  )
  assert.deepEqual(calls, [
    ['2', 1, 'fill', '样例'],
    ['3', 0, 'press', ''],
  ])
})

await test('stopping during a read discards the pending write', async () => {
  const controller = new AbortController()
  let actions = 0
  await assert.rejects(
    runNativePlan(
      parseNativePlan(source),
      {
        read: async () => {
          controller.abort()
          return snapshot
        },
        act: async () => {
          actions++
        },
      },
      controller.signal,
      () => {},
    ),
    { name: 'AbortError' },
  )
  assert.equal(actions, 0)
})
