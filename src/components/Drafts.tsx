import '@/styles/regression.css'
import '@/styles/agent.css'
import { dateText, desktop, previewMessage } from '@/desktop'
import { projectPath } from '@/lib/projects'
import { cn } from '@/lib/utils'
import { Workbench, type Draft, type SearchHit, type TestCase, type Workspace } from '@/mygo'
import { Check, FilePenLine, GitCompare, RefreshCw, Save, X } from 'lucide-react'
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Confirm, IconButton, Picker, Segment } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'

const states = [
  { value: 'pending', label: '待审核' },
  { value: 'accepted', label: '已接受' },
  { value: 'rejected', label: '已拒绝' },
]
const modes = [
  { value: 'ai', label: '中文步骤' },
  { value: 'yaml', label: 'YAML' },
  { value: 'script', label: '脚本' },
]
const fields = [
  ['name', '名称'],
  ['url', '目标网址'],
  ['mode', '执行方式'],
  ['steps', '中文操作'],
  ['expected', '预期结果'],
  ['yaml', 'YAML'],
  ['script', 'Playwright 脚本'],
  ['egoScript', 'ego lite 脚本'],
] as const
function Diff({ before, after }: { before: TestCase | undefined; after: TestCase }) {
  const changed = fields.filter(([key]) => before?.[key] !== after[key] && (!!before || !!after[key]))
  return (
    <div className="draft-diff">
      {!changed.length && <p className="console-hint">内容相同</p>}
      {changed.map(([key, title]) => (
        <div key={key}>
          <strong>{title}</strong>
          {before && <pre className="diff-minus">− {before[key] || '空'}</pre>}
          <pre className="diff-plus">+ {after[key] || '空'}</pre>
        </div>
      ))}
    </div>
  )
}
function Editor({ row, change }: { row: TestCase; change: (value: TestCase) => void }) {
  return (
    <div className="review-editor">
      <label>
        用例名称
        <Input value={row.name} onChange={(e) => change({ ...row, name: e.target.value })} />
      </label>
      <label>
        目标网址
        <Input value={row.url} onChange={(e) => change({ ...row, url: e.target.value })} />
      </label>
      <Segment label="草稿执行方式" options={modes} value={row.mode} onChange={(mode) => change({ ...row, mode })} />
      {fields.slice(3).map(([key, title]) => {
        if (
          row.mode === 'ai'
            ? key !== 'steps' && key !== 'expected'
            : row.mode === 'script'
              ? key !== 'script' && key !== 'egoScript'
              : key !== 'yaml'
        )
          return null
        return (
          <label key={key}>
            {title}
            <Textarea
              className={row.mode === 'ai' ? '' : 'code-field'}
              spellCheck={false}
              value={row[key]}
              onChange={(e) => change({ ...row, [key]: e.target.value })}
            />
          </label>
        )
      })}
      {row.mode === 'yaml' && <p className="console-hint">若 YAML 含 web.url，将以其中的网址为准。</p>}
    </div>
  )
}
interface Props {
  destination?: SearchHit | undefined
  edited: Record<string, TestCase>
  setEdited: Dispatch<SetStateAction<Record<string, TestCase>>>
  library: Workspace
  revision: number
  onError: (e: unknown) => void
  onNotice: (message: string) => void
  afterReview: () => Promise<void>
  dirtyID: string
}
export default function Drafts({
  library,
  revision,
  onError,
  onNotice,
  afterReview,
  dirtyID,
  destination,
  edited,
  setEdited,
}: Props) {
  const [drafts, setDrafts] = useState<Draft[]>()
  const [filter, setFilter] = useState(destination?.status ?? 'pending')
  const [selected, setSelected] = useState(destination?.draftId ?? '')
  const [checked, setChecked] = useState<string[]>([])
  const [view, setView] = useState('diff')
  const [refresh, setRefresh] = useState(0)
  const [confirm, setConfirm] = useState<'accept' | 'reject' | null>(null)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!desktop) return
    let canceled = false
    void Workbench.drafts()
      .then((rows) => {
        if (!canceled) setDrafts(rows)
      })
      .catch(onError)
    return () => {
      canceled = true
    }
  }, [revision, refresh, onError])
  const visible = drafts?.filter((d) => d.status === filter) ?? []
  const d = visible.find((item) => item.id === selected) ?? visible[0]
  useEffect(() => {
    if (d?.id && d.id === destination?.draftId)
      document.querySelector('.draft-row.selected')?.scrollIntoView({ block: 'nearest' })
  }, [d?.id, destination])
  const row = d && (edited[d.id] ?? d.case)
  const original = library.cases.find((c) => c.id === row?.id)
  const reviewable = filter === 'pending'
  const chosen = visible.filter((item) => checked.includes(item.id))
  const targets = chosen.length ? chosen : d ? [d] : []
  async function act(action: 'accept' | 'reject' | 'save') {
    if (!d || pending) return
    const list = action === 'save' ? [d] : targets
    if (action === 'accept' && dirtyID && list.some((item) => item.case.id === dirtyID)) {
      onError('「端到端测试」还有未保存的更改，请先处理该用例')
      return
    }
    setPending(true)
    try {
      await Workbench.review(
        list.map((item) => ({ id: item.id, case: edited[item.id] ?? item.case })),
        action,
      )
      setEdited((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !list.some((item) => item.id === id))))
      setChecked([])
      setRefresh((n) => n + 1)
      await afterReview()
      onNotice(action === 'save' ? '草稿已保存' : (action === 'accept' ? '已接受 ' : '已拒绝 ') + list.length + ' 份草稿')
    } catch (e) {
      onError(e)
    } finally {
      setPending(false)
    }
  }
  return (
    <main className="workspace-layout draft-layout">
      <section className="surface list-panel">
        <div className="list-top">
          <h2>
            审核列表 <span className="total-count">{visible.length}</span>
          </h2>
          <IconButton label="刷新草稿" icon={RefreshCw} onClick={() => setRefresh((n) => n + 1)} disabled={!desktop} />
        </div>
        <div className="draft-filter">
          <Picker
            label="审核状态"
            options={states}
            value={filter}
            onChange={(value) => {
              setFilter(value)
              setChecked([])
              setSelected('')
              setView('diff')
            }}
          />
          {reviewable && (
            <label>
              <Checkbox
                aria-label="全选草稿"
                checked={!!visible.length && visible.length === chosen.length}
                indeterminate={chosen.length > 0 && chosen.length !== visible.length}
                disabled={!visible.length}
                onCheckedChange={(v) => setChecked(v ? visible.map((item) => item.id) : [])}
              />
              全选
            </label>
          )}
        </div>
        <div className="case-rows">
          {visible.map((item) => (
            <div key={item.id} className={cn('draft-row', d?.id === item.id && 'selected')}>
              {reviewable && (
                <Checkbox
                  aria-label={'选择草稿' + item.case.name}
                  checked={checked.includes(item.id)}
                  onCheckedChange={(v) => setChecked((old) => (v ? [...old, item.id] : old.filter((id) => id !== item.id)))}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setSelected(item.id)
                  setView('diff')
                }}
              >
                <strong>
                  {edited[item.id] ? '● ' : ''}
                  {item.case.name}
                </strong>
                <small>
                  {item.baseVersion ? '修改' : '新增'} · {item.source === 'repair' ? '修复建议' : item.source.toUpperCase()} ·{' '}
                  {dateText(item.created)}
                </small>
              </button>
            </div>
          ))}
        </div>
      </section>
      {!desktop || drafts?.length === 0 || (!d && drafts) ? (
        <Empty className="surface console-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FilePenLine />
            </EmptyMedia>
            <EmptyTitle>暂无{states.find((s) => s.value === filter)?.label}草稿</EmptyTitle>
            <EmptyDescription>
              {desktop ? '修复建议和 Agent 提交的用例会先进入草稿箱，审核通过后才可执行。' : previewMessage}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : !d || !row ? (
        <div className="loading">
          <Spinner />
        </div>
      ) : (
        <section className="surface console-section draft-detail">
          <div className="console-heading">
            <h2>{d.baseVersion ? '修改用例' : '新增用例'}</h2>
            <span className="console-hint">
              {projectPath(library.projects, row.projectID ?? '')
                .map((p) => p.name)
                .join(' / ') || '项目已删除'}
            </span>
          </div>
          <div className="console-controls">
            {reviewable ? (
              <Segment
                label="审核视图"
                options={[
                  { value: 'diff', label: '内容对比', icon: GitCompare },
                  { value: 'edit', label: '编辑草稿', icon: FilePenLine },
                ]}
                value={view}
                onChange={setView}
              />
            ) : (
              <h3>已审核内容</h3>
            )}
            {reviewable && (
              <Button variant="outline" size="sm" disabled={pending || !edited[d.id]} onClick={() => void act('save')}>
                <Save />
                保存草稿
              </Button>
            )}
          </div>
          {reviewable && (
            <p className="console-hint">
              接受只会更新用例库。请核对网址、操作及所有脚本，尤其是登录后的行为。{d.baseVersion && ' 原版本 ' + d.baseVersion}
            </p>
          )}
          {d.advice && <p className="console-hint">{d.advice}</p>}
          {reviewable && view === 'edit' ? (
            <Editor row={row} change={(value) => setEdited((prev) => ({ ...prev, [d.id]: value }))} />
          ) : (
            <Diff before={reviewable ? original : undefined} after={row} />
          )}
          {reviewable && (
            <div className="review-actions">
              <span>{chosen.length ? '已勾选 ' + chosen.length + ' 份' : '当前草稿'}</span>
              <Button disabled={pending} size="sm" variant="outline" onClick={() => setConfirm('reject')}>
                <X />
                拒绝
              </Button>
              <Button disabled={pending} size="sm" onClick={() => setConfirm('accept')}>
                <Check />
                接受入库
              </Button>
            </div>
          )}
          {confirm && (
            <Confirm
              title={(confirm === 'accept' ? '接受 ' : '拒绝 ') + targets.length + ' 份草稿？'}
              action={confirm === 'accept' ? '确认接受' : '确认拒绝'}
              description={
                (confirm === 'accept' ? '将保存所选草稿及其编辑内容，不会启动测试。' : '拒绝后不会更改原用例。') +
                targets
                  .slice(0, 4)
                  .map((item) => item.case.name)
                  .join('、') +
                (targets.length > 4 ? '…' : '')
              }
              onClose={() => setConfirm(null)}
              onConfirm={() => void act(confirm)}
            />
          )}
        </section>
      )}
    </main>
  )
}
