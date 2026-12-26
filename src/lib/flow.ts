import { dump, JSON_SCHEMA, load } from 'js-yaml'
import type { TestCase } from '../mygo'

export const operations = [
  { value: 'aiAct', label: 'AI 操作' },
  { value: 'aiWaitFor', label: '等待条件' },
  { value: 'sleep', label: '等待毫秒' },
  { value: 'aiAssert', label: '验证结果' },
] as const
export type Action = Record<string, unknown>
export interface FlowTask {
  name?: string
  flow: Action[]
}
export interface FlowPlan {
  tasks: FlowTask[]
}
export function readFlow(input: TestCase): FlowPlan {
  if (input.mode === 'yaml' && input.yaml.trim()) {
    const plan = load(input.yaml, { schema: JSON_SCHEMA }) as FlowPlan | null
    if (!Array.isArray(plan?.tasks) || !plan.tasks.length || plan.tasks.some((t) => !Array.isArray(t.flow)))
      throw Error('请先修正 YAML 的任务结构')
    return plan
  }
  const flow: Action[] = input.steps
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((aiAct) => ({ aiAct }))
  if (input.expected.trim()) flow.push({ aiAssert: input.expected.trim() })
  if (!flow.length) flow.push({ aiAct: '' })
  return { tasks: [{ name: input.name || '检查页面', flow }] }
}
export function operationOf(action: Action) {
  if (Object.keys(action).length !== 1) return
  const key = operations.find((op) => Object.hasOwn(action, op.value))?.value
  if (!key || (key !== 'sleep' && typeof action[key] !== 'string')) return
  return key
}
export function writeFlow(draft: TestCase, plan: FlowPlan): TestCase {
  for (const [i, t] of plan.tasks.entries()) {
    if (!t.flow.length) throw Error('任务 ' + (i + 1) + ' 至少需要一个步骤')
    for (const [j, action] of t.flow.entries()) {
      const kind = operationOf(action)
      if (!kind) continue
      const value = action[kind]
      if (kind === 'sleep' ? !Number.isSafeInteger(value) || Number(value) <= 0 : !String(value).trim())
        throw Error('请检查第 ' + (i + 1) + ' 个任务的第 ' + (j + 1) + ' 步')
    }
  }
  const flow = plan.tasks[0]!.flow
  if (
    draft.mode === 'ai' &&
    plan.tasks.length === 1 &&
    operationOf(flow.at(-1)!) === 'aiAssert' &&
    flow.length > 1 &&
    flow.slice(0, -1).every((a) => operationOf(a) === 'aiAct' && !String(a['aiAct']).includes('\n'))
  ) {
    return {
      ...draft,
      steps: flow
        .slice(0, -1)
        .map((a) => a['aiAct'])
        .join('\n'),
      expected: String(flow.at(-1)!['aiAssert']),
    }
  }
  return { ...draft, mode: 'yaml', yaml: dump(plan, { noRefs: true, lineWidth: -1, quotingType: '"' }) }
}
