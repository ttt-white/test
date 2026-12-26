import { deleteCase, host } from '@/desktop'
import { workerOptions } from '@/lib/concurrency'
import { cn } from '@/lib/utils'
import type { CaseResult, Run, TestCase, Workspace } from '@/mygo'
import {
  CheckCheck,
  ClipboardList,
  Copy,
  FilePenLine,
  FilePlus2,
  Globe,
  ListFilter,
  ListPlus,
  ListTodo,
  Plus,
  Save,
  Search,
  SquareCheckBig,
  TextCursorInput,
  Trash2,
} from 'lucide-react'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { parseYaml } from '../../e2e/yaml'
import { Results } from './Results'
import { Confirm, IconButton, Picker, Status } from './shared'
import { StepEditor } from './StepEditor'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Field, FieldGroup, FieldLabel } from './ui/field'
import { Input } from './ui/input'
import { Separator } from './ui/separator'

interface Props {
  ego: boolean
  workers: number
  onWorkers: (n: number) => void
  cases: TestCase[]
  draft: TestCase | null
  edit: (c: TestCase | null) => void
  dirty: boolean
  onSave: (c: TestCase) => Promise<TestCase>
  onRefresh: () => Promise<Workspace>
  checked: string[]
  onCheck: Dispatch<SetStateAction<string[]>>
  current: Run | null
  history: Run[]
  onError: (e: unknown) => void
  onHistory: () => void
  onSmoke: () => void
  headless: boolean
  busy: boolean
}
const fresh: TestCase = { id: '', name: '', url: '', steps: '', expected: '', mode: 'ai', script: '', egoScript: '', yaml: '' }
const glyphs: Record<string, typeof Globe> = {
  'todo-add': ListPlus,
  'todo-complete': CheckCheck,
  'todo-filter': ListFilter,
  'web-form': TextCursorInput,
  checkboxes: SquareCheckBig,
}
const concurrency = workerOptions.map((n) => ({ value: String(n), label: n === 1 ? '顺序执行' : `并行 ${n} 条` }))
export function Cases({
  ego,
  workers,
  onWorkers,
  cases,
  draft,
  edit,
  dirty,
  onSave,
  onRefresh,
  checked,
  onCheck,
  current,
  history,
  onError,
  onHistory,
  onSmoke,
  headless,
  busy,
}: Props) {
  const [query, setQuery] = useState('')
  const [confirm, setConfirm] = useState<'delete' | TestCase | null>(null)
  const [saving, setSaving] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const visible = cases.filter((c) =>
    [c.name, c.url, c.steps, c.expected, c.script, c.egoScript, c.yaml].some((value) =>
      value.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  let yamlTarget = ''
  if (draft?.mode === 'yaml') {
    try {
      yamlTarget = parseYaml(draft.yaml).url
    } catch {
      /* Errors appear below the YAML editor. */
    }
  }
  const count = visible.filter((c) => checked.includes(c.id)).length
  const recent = new Map<string, CaseResult>()
  for (const run of current ? [current, ...history] : history) {
    if (run.smoke) continue
    for (const c of run.cases) if (!recent.has(c.id)) recent.set(c.id, c)
  }
  async function persist(row: TestCase) {
    if (saving) return
    setSaving(true)
    try {
      await onSave(row)
      setQuery('')
    } catch (e) {
      onError(e)
    } finally {
      setSaving(false)
    }
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || document.querySelector('[role=dialog],[role=alertdialog]')) return
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
      if (e.key.toLowerCase() === 's' && draft) {
        e.preventDefault()
        if (dirty && !busy) void persist(draft)
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  })
  function open(c: TestCase) {
    edit(c)
    if (!c.id) {
      onCheck([])
      setQuery('')
      requestAnimationFrame(() => name.current?.focus())
    }
  }
  function request(c: TestCase) {
    if (draft?.id === c.id && c.id) return
    if (dirty) {
      setConfirm(c)
      return
    }
    open(c)
  }
  async function remove() {
    if (!draft) return
    try {
      if (draft.id) {
        await deleteCase(draft.id)
        onCheck((v) => v.filter((x) => x !== draft.id))
      }
      const next = await onRefresh()
      edit(next.cases[0] ?? null)
    } catch (e) {
      onError(e)
    }
  }
  const selectVisible = (value: boolean) => {
    const ids = visible.map((c) => c.id)
    onCheck((old) => (value ? [...new Set([...old, ...ids])] : old.filter((id) => !ids.includes(id))))
  }
  return (
    <main className="workspace-layout">
      <section className="surface list-panel" aria-label="用例列表">
        <div className="list-top">
          <h2>
            用例列表 <span className="total-count">{cases.length}</span>
          </h2>
          <Button size="sm" variant="outline" onClick={() => request(fresh)} disabled={saving}>
            <Plus data-icon="inline-start" />
            新建
          </Button>
        </div>
        <div className="search-box">
          <Search />
          <Input
            type="search"
            ref={search}
            value={query}
            aria-label="搜索用例"
            placeholder="搜索用例"
            onChange={(e) => setQuery(e.target.value)}
          />
          {!query && <kbd>⌘ K</kbd>}
        </div>
        <div className="all-row">
          <Checkbox
            id="select-all"
            disabled={!visible.length}
            checked={count > 0 && count === visible.length}
            indeterminate={count > 0 && count < visible.length}
            onCheckedChange={selectVisible}
          />
          <label htmlFor="select-all">全选</label>
          {checked.length > 0 && (
            <button className="clear-selection" aria-label={`清空已选 (${checked.length})`} onClick={() => onCheck([])}>
              清空
            </button>
          )}
          <div
            className="batch-picker"
            title={
              ego
                ? '每条并行用例独占一个 ego lite 空间，后续用例会复用空闲空间'
                : '勾选多条用例后生效，并行执行会同时占用模型与浏览器资源'
            }
          >
            <Picker
              value={String(workers)}
              label="批量执行方式"
              options={concurrency}
              onChange={(n) => onWorkers(Number(n))}
              disabled={busy}
            />
          </div>
        </div>
        <div className="case-rows">
          {visible.map((row) => {
            const Glyph = glyphs[row.id] ?? ListTodo
            const result = recent.get(row.id)
            const space = result?.status === 'running' && result.egoSpace
            return (
              <div key={row.id} className={cn('case-row', draft?.id === row.id && 'active')}>
                <Checkbox
                  aria-label={`选择${row.name}`}
                  checked={checked.includes(row.id)}
                  onCheckedChange={(val) => onCheck((old) => (val ? [...old, row.id] : old.filter((id) => id !== row.id)))}
                />
                <button
                  className="case-link"
                  aria-current={draft?.id === row.id ? 'true' : undefined}
                  onClick={() => request(row)}
                  disabled={saving}
                >
                  <span className={cn('case-symbol', glyphs[row.id] ? row.id : 'custom')}>
                    <Glyph />
                  </span>
                  <span className="row-text">
                    <strong>{row.name}</strong>
                    <small>
                      {space ? <span className="text-primary font-medium">空间 {space} · </span> : null}
                      {row.mode === 'script' && '脚本 · '}
                      {row.mode === 'yaml' && 'YAML · '}
                      {host(row.url)}
                    </small>
                  </span>
                  <Status compact status={result?.status ?? 'idle'} />
                </button>
              </div>
            )
          })}
          {!visible.length && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ClipboardList />
                </EmptyMedia>
                <EmptyTitle>{query ? '没有匹配的用例' : '暂无用例'}</EmptyTitle>
                <EmptyDescription>{query ? '试试其他名称或网址' : '点击新建添加测试用例'}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
        <div className="list-foot">
          <span>
            {checked.length
              ? checked.length === 1
                ? '已选 1 条 · 单条运行'
                : `已选 ${checked.length} 条 · ${workers > 1 ? `最多并行 ${Math.min(workers, checked.length)} 条` : '顺序执行'}`
              : '未勾选时运行当前用例'}
          </span>
        </div>
      </section>
      <div className="detail-column">
        {draft ? (
          <section className="surface editor-panel">
            <div className="panel-heading">
              <h2>
                <FilePenLine />
                {draft.id ? '用例详情' : '新建用例'}
                {dirty ? <span className="unsaved">未保存</span> : <Status status={recent.get(draft.id)?.status ?? 'idle'} />}
              </h2>
              <div className="action-group">
                <IconButton
                  label="复制用例"
                  icon={Copy}
                  disabled={!draft.name || saving}
                  onClick={() => {
                    onCheck([])
                    void persist({ ...draft, id: '', name: draft.name + ' 副本' })
                  }}
                />
                <IconButton
                  label={draft.id ? '删除用例' : '取消新建'}
                  icon={Trash2}
                  disabled={saving || busy}
                  onClick={() => setConfirm('delete')}
                />
                <Separator orientation="vertical" />
                <Button
                  variant={dirty ? 'default' : 'outline'}
                  size="sm"
                  disabled={saving || busy}
                  onClick={() => void persist(draft)}
                  title="保存用例 ⌘ S"
                >
                  <Save data-icon="inline-start" />
                  保存
                </Button>
              </div>
            </div>
            <FieldGroup className="case-form" key={draft.id}>
              <div className="case-meta">
                <Field>
                  <FieldLabel htmlFor="case-name">用例名称</FieldLabel>
                  <Input
                    ref={name}
                    id="case-name"
                    placeholder="填写用例名称"
                    value={draft.name}
                    onChange={(e) => edit({ ...draft, name: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="case-url">目标网址{yamlTarget && <span>在 YAML 中编辑</span>}</FieldLabel>
                  <div className="url-input">
                    <Globe />
                    <Input
                      id="case-url"
                      type="url"
                      spellCheck={false}
                      placeholder="https://example.com"
                      readOnly={!!yamlTarget}
                      value={yamlTarget || draft.url}
                      onChange={(e) => edit({ ...draft, url: e.target.value })}
                    />
                  </div>
                </Field>
              </div>
              <StepEditor
                ego={ego}
                draft={draft}
                edit={edit}
                runs={current ? [current, ...history] : history}
                onError={onError}
              />
            </FieldGroup>
          </section>
        ) : (
          <section className="surface">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FilePlus2 />
                </EmptyMedia>
                <EmptyTitle>创建第一条用例</EmptyTitle>
                <EmptyDescription>输入网址、操作步骤和预期结果即可开始。</EmptyDescription>
              </EmptyHeader>
              <Button onClick={() => request(fresh)}>新建用例</Button>
            </Empty>
          </section>
        )}
        <Results key={current?.id} run={current} onHistory={onHistory} onSmoke={onSmoke} headless={headless} />
      </div>
      {confirm && (
        <Confirm
          title={confirm === 'delete' ? (draft?.id ? '删除此用例？' : '放弃新建用例？') : '放弃未保存的更改？'}
          description={confirm === 'delete' ? '移除当前用例后，已有的运行记录仍会保留。' : '切换用例将丢失当前修改。'}
          action={confirm === 'delete' ? '确认移除' : '放弃并切换'}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm === 'delete') void remove()
            else open(confirm)
          }}
        />
      )}
    </main>
  )
}
