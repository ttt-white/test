import { desktop, errorText, library, storageKey } from '@/desktop'
import { Workbench, type CaseMetadata, type MetadataEdit, type TestCase } from '@/mygo'
import '@/styles/agent.css'
import '@/styles/regression.css'
import { useState } from 'react'
import { Message, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'

function metadata(c: TestCase): CaseMetadata {
  return { tags: c.tags ?? '', owner: c.owner ?? '', priority: c.priority ?? '' }
}
function splitTags(raw: string) {
  return raw.split(/[，、,\s]+/).filter(Boolean)
}
function equal(a: CaseMetadata, b: CaseMetadata) {
  return a.tags === b.tags && a.owner === b.owner && a.priority === b.priority
}
async function apply(items: MetadataEdit[]) {
  const encoder = new TextEncoder()
  for (const { after } of items)
    if (encoder.encode(after.owner).length > 128 || encoder.encode(after.tags).length > 512)
      throw Error('负责人最多 128 字节，标签合计最多 512 字节')
  if (desktop) return Workbench.updateCaseMetadata(items)
  const data = await library()
  const changes = new Map(items.map((item) => [item.id, item]))
  const versions: NonNullable<typeof data.versions> = []
  data.cases = data.cases.map((c) => {
    const item = changes.get(c.id)
    if (!item) return c
    if (!equal(metadata(c), item.before)) throw Error('用例属性已被修改，请刷新后重新确认')
    changes.delete(c.id)
    versions.push({ case: c, at: Date.now(), version: '' })
    return { ...c, ...item.after }
  })
  if (changes.size) throw Error('用例已删除，请重新选择')
  data.versions = [...versions, ...(data.versions ?? [])]
  localStorage.setItem(storageKey, JSON.stringify(data))
}

export default function BatchMetadata({
  rows,
  close,
  done,
}: {
  rows: TestCase[]
  close: () => void
  done: (total: number) => Promise<void>
}) {
  const [original] = useState(rows)
  const [mode, setMode] = useState('keep')
  const [tags, setTags] = useState('')
  const [owner, setOwner] = useState('')
  const [assign, setAssign] = useState(false)
  const [priority, setPriority] = useState('keep')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const values = new Set(splitTags(tags))
  const edits = original.flatMap((c) => {
    const before = metadata(c)
    const current = splitTags(before.tags)
    const updated =
      mode === 'add'
        ? [...new Set([...current, ...values])]
        : mode === 'remove'
          ? current.filter((t) => !values.has(t))
          : mode === 'replace'
            ? [...values]
            : current
    const after = {
      tags: mode === 'keep' ? before.tags : updated.join(','),
      owner: assign ? owner.trim() : before.owner,
      priority: priority === 'keep' ? before.priority : priority === 'none' ? '' : priority,
    }
    return equal(before, after) ? [] : [{ id: c.id, name: c.name, before, after }]
  })
  async function save() {
    setPending(true)
    setError('')
    try {
      await apply(edits.map(({ id, before, after }) => ({ id, before, after })))
      await done(edits.length)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close()
      }}
    >
      <DialogContent className="preset-dialog" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>批量编辑用例属性</DialogTitle>
          <DialogDescription>
            已选 {original.length} 条，含筛选后隐藏的用例。仅保存下方变更，保留每条用例的历史版本。
          </DialogDescription>
        </DialogHeader>
        <label className="preset-field">
          标签操作
          <Picker
            label="标签操作"
            disabled={pending}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'keep', label: '保持原标签' },
              { value: 'add', label: '追加标签' },
              { value: 'remove', label: '移除指定标签' },
              { value: 'replace', label: '替换全部标签' },
            ]}
          />
        </label>
        {mode !== 'keep' && (
          <Input
            aria-label="批量标签"
            value={tags}
            disabled={pending}
            placeholder={mode === 'replace' ? '留空将清除所有标签' : '用逗号或空格分隔多个标签'}
            onChange={(e) => setTags(e.target.value)}
          />
        )}
        <label className="console-actions">
          <Checkbox checked={assign} onCheckedChange={setAssign} disabled={pending} />
          更改负责人
        </label>
        {assign && (
          <Input
            aria-label="批量负责人"
            placeholder="留空将清除负责人"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            disabled={pending}
          />
        )}
        <label className="preset-field">
          优先级
          <Picker
            label="批量优先级"
            value={priority}
            disabled={pending}
            onChange={setPriority}
            options={[
              { value: 'keep', label: '保持原优先级' },
              { value: 'none', label: '清除优先级' },
              ...['P0', 'P1', 'P2', 'P3'].map((value) => ({ value, label: value })),
            ]}
          />
        </label>
        <div className="target-list" aria-label="属性变更预览">
          {edits.length === 0 && <p className="console-hint">还没有需要更新的属性。</p>}
          {edits.slice(0, 100).map((e) => (
            <div key={e.id}>
              <strong>{e.name}</strong>
              <small>
                {(
                  [
                    ['tags', '标签'],
                    ['owner', '负责人'],
                    ['priority', '优先级'],
                  ] as const
                )
                  .filter(([k]) => e.after[k] !== e.before[k])
                  .map(([k, title]) => title + ' ' + (e.before[k] || '空') + ' → ' + (e.after[k] || '空'))
                  .join(' · ')}
              </small>
            </div>
          ))}
          {edits.length > 100 && <p className="console-hint">仅显示前 100 条，其余 {edits.length - 100} 条一同更新。</p>}
        </div>
        {error && <Message>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          <Button disabled={pending || !edits.length} onClick={() => void save()}>
            保存 {edits.length} 条变更
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
