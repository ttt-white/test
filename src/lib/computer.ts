import type { ComputerControl, ComputerView } from '../mygo.ts'

export const nativeVerbs = {
  press: '点击',
  fill: '填写',
  check: '检查',
  up: '向上滚动',
  down: '向下滚动',
  left: '向左滚动',
  right: '向右滚动',
}
export type NativeAction = keyof typeof nativeVerbs
export interface NativeStep {
  action: NativeAction
  name: string
  value: string
}

export function actionsFor(kind: string): NativeAction[] {
  switch (kind) {
    case 'press':
      return ['press']
    case 'fill':
      return ['fill']
    case 'vertical':
      return ['up', 'down']
    case 'horizontal':
      return ['left', 'right']
    default:
      return ['check']
  }
}

export function nativeInstruction(action: NativeAction, name: string) {
  // A native control name is untrusted data. It must never expand to more
  // instructions, including when pasted into the editable plan.
  if (!name.trim() || /[「」\r\n\u2028\u2029]/.test(name)) throw Error('控件名称含特殊字符，请改用其他控件')
  return action === 'fill' ? '在「' + name + '」填写「」' : nativeVerbs[action] + '「' + name + '」'
}

export function parseNativePlan(source: string): NativeStep[] {
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) throw Error('请先编写操作，或从窗口控件加入步骤')
  if (lines.length > 40) throw Error('一次最多执行 40 步，请分段核对')
  return lines.map((line, index) => {
    const at = '第 ' + (index + 1) + ' 步'
    const input = line.match(/^在\s*「([^「」]+)」\s*(?:填写|输入)\s*「([^「」]*)」$/)
    if (input) {
      if (!input[2]) throw Error(at + ' 请填写测试内容')
      if (new TextEncoder().encode(input[2]).length > 4096) throw Error(at + ' 填写内容超过 4096 字节')
      return { action: 'fill', name: input[1]!, value: input[2] }
    }
    const match = line.match(/^(点击|验证|检查|向[上下左右]滚动)\s*(?:「([^「」]+)」)?$/)
    if (match) {
      const verb = match[1] === '验证' ? '检查' : match[1]
      const action = (Object.keys(nativeVerbs) as NativeAction[]).find((key) => nativeVerbs[key] === verb)
      if (action && (match[2] || verb?.endsWith('滚动'))) return { action, name: match[2] ?? '', value: '' }
    }
    throw Error(at + ' 格式不正确。请用「」括起控件名，每行只写一个操作')
  })
}

export function controlIndex(controls: ComputerControl[], step: NativeStep) {
  const matches = controls.flatMap((c, index) =>
    (!step.name || c.name === step.name) && (step.action === 'check' || actionsFor(c.kind).includes(step.action)) ? [index] : [],
  )
  if (matches.length > 1 && step.action !== 'check') throw Error('匹配到多个控件，请先在目标应用中缩小范围')
  return matches[0]
}

export interface ComputerClient {
  read: () => Promise<ComputerView>
  act: (id: string, index: number, action: string, value: string) => Promise<void>
}

// Re-read the same pinned window after every action. Only observations may
// repeat while a control loads. Never repeat a write on a delayed reply.
export async function runNativePlan(
  plan: NativeStep[],
  client: ComputerClient,
  signal: AbortSignal,
  progress: (index: number, status: 'running' | 'passed') => void,
) {
  for (const [i, step] of plan.entries()) {
    signal.throwIfAborted()
    progress(i, 'running')
    const deadline = Date.now() + 3000
    for (;;) {
      signal.throwIfAborted()
      const view = await client.read()
      signal.throwIfAborted()
      const index = controlIndex(view.controls, step)
      if (index !== undefined) {
        await client.act(view.id, index, step.action, step.value)
        progress(i, 'passed')
        break
      }
      if (Date.now() >= deadline || view.truncated) throw Error('没有找到匹配的控件，请检查名称和当前窗口')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    if (i < plan.length - 1) await new Promise((resolve) => setTimeout(resolve, 180))
  }
}
