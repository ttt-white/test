import { errorText } from '@/desktop'
import { operationOf, operations, readFlow, writeFlow, type Action, type FlowPlan } from '@/lib/flow'
import type { TestCase } from '@/mygo'
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { parseYaml } from '../../e2e/yaml'
import { Confirm, IconButton, Message, Picker } from './shared'
import { Button } from './ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'

function inspect(row: TestCase) {
  try {
    if (row.mode === 'yaml' && row.yaml.trim()) parseYaml(row.yaml)
    return { plan: readFlow(row), error: '' }
  } catch (e) {
    return { plan: undefined, error: errorText(e) }
  }
}
export function FlowEditor({ draft, edit, close }: { draft: TestCase; edit: (item: TestCase) => void; close: () => void }) {
  const [input] = useState(() => inspect(draft))
  const [plan, setPlan] = useState<FlowPlan | undefined>(input.plan)
  const [confirmation, setConfirmation] = useState<TestCase>()
  const [error, setError] = useState(input.error)
  const drag = useRef<{ task: number; index: number } | null>(null)
  const [ids, setIDs] = useState(
    () => new Map(input.plan?.tasks.flatMap((t) => t.flow.map((a) => [a, crypto.randomUUID()] as const))),
  )
  // IDs belong to editable rows so keyboard focus survives a move.
  function update(i: number, fn: (rows: Action[]) => void, retain?: number) {
    if (!plan) return
    const tasks = plan.tasks.slice()
    const task = tasks[i]!
    const flow = task.flow.slice()
    fn(flow)
    tasks[i] = { ...task, flow }
    const next = new Map(ids)
    for (const [j, item] of flow.entries())
      if (!next.has(item)) next.set(item, (retain === j ? ids.get(task.flow[j]!) : undefined) ?? crypto.randomUUID())
    for (const old of task.flow) if (!flow.includes(old)) next.delete(old)
    setIDs(next)
    setPlan({ ...plan, tasks })
    setError('')
  }
  function move(i: number, j: number, to: number) {
    if (to === j) return
    update(i, (flow) => {
      flow.splice(to, 0, flow.splice(j, 1)[0]!)
    })
  }
  function apply(next: TestCase) {
    edit(next)
    close()
  }
  function accept() {
    if (!plan) return
    try {
      const next = writeFlow(draft, plan)
      if (next.mode === 'yaml') parseYaml(next.yaml)
      if (next.mode === 'yaml' && (draft.mode === 'ai' || /(^|\s)#/m.test(draft.yaml))) setConfirmation(next)
      else apply(next)
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>可视化步骤</DialogTitle>
        <DialogDescription>
          拖动手柄或用上下箭头调整顺序。普通中文操作和最后一条断言沿用 AI 模式。等待和多条断言可转换为 YAML。
        </DialogDescription>
      </DialogHeader>
      <div className="versions-list flow-editor">
        {plan?.tasks.map((task, i) => (
          <section key={i}>
            <strong>{task.name || '任务 ' + (i + 1)}</strong>
            {task.flow.map((action, j) => {
              const kind = operationOf(action)
              const key = ids.get(action)
              function replace(k: string, value: string | number) {
                update(
                  i,
                  (rows) => {
                    rows[j] = { [k]: value }
                  },
                  j,
                )
              }
              return (
                <div
                  key={key}
                  className="flow-line"
                  onDragOver={(e) => {
                    if (drag.current?.task === i) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const origin = drag.current
                    drag.current = null
                    if (origin?.task === i) move(i, origin.index, j)
                  }}
                >
                  <div className="console-actions">
                    <span
                      className="flow-handle"
                      draggable
                      onDragStart={(e) => {
                        drag.current = { task: i, index: j }
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', String(j + 1))
                      }}
                      onDragEnd={() => {
                        drag.current = null
                      }}
                    >
                      <GripVertical size={15} />
                      {j + 1}
                    </span>
                    {kind ? (
                      <Picker
                        label={'第 ' + (j + 1) + ' 步类型'}
                        value={kind}
                        options={[...operations]}
                        onChange={(k) => replace(k, k === 'sleep' ? 1000 : kind === 'sleep' ? '' : String(action[kind]))}
                      />
                    ) : (
                      <small>复杂操作 · 可在 YAML 源码中编辑</small>
                    )}
                    <IconButton
                      label={'上移第 ' + (j + 1) + ' 步'}
                      icon={ArrowUp}
                      onClick={() => move(i, j, j - 1)}
                      disabled={!j}
                    />
                    <IconButton
                      label={'下移第 ' + (j + 1) + ' 步'}
                      icon={ArrowDown}
                      onClick={() => move(i, j, j + 1)}
                      disabled={j === task.flow.length - 1}
                    />
                    <IconButton
                      label={'移除第 ' + (j + 1) + ' 步'}
                      icon={Trash2}
                      onClick={() => update(i, (rows) => rows.splice(j, 1))}
                      disabled={task.flow.length === 1}
                    />
                  </div>
                  {kind === 'sleep' ? (
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={'第 ' + (j + 1) + ' 步等待毫秒'}
                      value={Number(action[kind]) || ''}
                      onChange={(e) => replace(kind, Number(e.target.value))}
                    />
                  ) : kind ? (
                    <Textarea
                      aria-label={'第 ' + (j + 1) + ' 步内容'}
                      value={String(action[kind])}
                      onChange={(e) => replace(kind, e.target.value)}
                    />
                  ) : (
                    <pre>{JSON.stringify(action, null, 2)}</pre>
                  )}
                </div>
              )
            })}
            <div className="console-actions">
              {operations.map((o) => (
                <Button
                  key={o.value}
                  size="xs"
                  variant="outline"
                  onClick={() => update(i, (flow) => flow.push({ [o.value]: o.value === 'sleep' ? 1000 : '' }))}
                >
                  <Plus />
                  {o.label}
                </Button>
              ))}
            </div>
          </section>
        ))}
      </div>
      {error && <Message>{error}</Message>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button disabled={!plan} onClick={accept}>
          应用到编辑区
        </Button>
      </DialogFooter>
      {confirmation && (
        <Confirm
          title={draft.mode === 'ai' ? '切换到 YAML 模式？' : '重新排版 YAML？'}
          description={
            draft.mode === 'ai'
              ? '当前步骤需要 YAML 才能执行。保留原来的中文步骤，替换编辑区中的 YAML 内容，保存后生效。'
              : '可视化编辑会重新排版 YAML，原有注释将被移除。保存前可以在编辑器中核对。'
          }
          action="确认应用"
          onClose={() => setConfirmation(undefined)}
          onConfirm={() => apply(confirmation)}
        />
      )}
    </>
  )
}
