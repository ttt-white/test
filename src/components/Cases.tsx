import { deleteCase } from '@/desktop'
import { workerLimit } from '@/lib/concurrency'
import { projectOptions, projectPath, projectTree, readCollapsed } from '@/lib/projects'
import type { CaseResult, LoginChange, Project, Run, SearchHit, TestCase, Workspace } from '@/mygo'
import { ClipboardList, Copy, FilePenLine, FilePlus2, FolderPlus, Globe, Plus, Save, Search, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { parseYaml } from '../../e2e/yaml'
import { CaseTree } from './CaseTree'
import { LoginEditor } from './LoginEditor'
import { ProjectDialog, type ProjectAction } from './ProjectDialog'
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
  destination?: SearchHit | undefined
  globalLimit: number
  ego: boolean
  workers: number
  onWorkers: (n: number) => void
  projects: Project[]
  cases: TestCase[]
  draft: TestCase | null
  edit: (c: TestCase | null) => void
  dirty: boolean
  login: LoginChange | null
  onLogin: (change: LoginChange | null) => void
  onSave: (c: TestCase, change: LoginChange | null) => Promise<TestCase>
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
function WorkerInput({ workers, onWorkers, busy }: Pick<Props, 'workers' | 'onWorkers' | 'busy'>) {
  const [typing, setTyping] = useState<string | null>(null)
  const value = busy ? String(workers) : (typing ?? String(workers))
  const invalid = !workerLimit(value)
  return (
    <label className="batch-picker" title="填写同时运行的用例数，1 为顺序执行。实际并行数受用例数量和全局上限限制。">
      并行
      <Input
        type="number"
        min={1}
        step={1}
        inputMode="numeric"
        aria-label="并行数量"
        aria-invalid={invalid}
        disabled={busy}
        value={value}
        onFocus={(e) => e.target.select()}
        onBlur={() => setTyping(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onChange={(e) => {
          const raw = e.target.value
          setTyping(raw)
          const n = workerLimit(raw)
          if (n) onWorkers(n)
        }}
      />
      条
    </label>
  )
}
export function Cases({
  destination,
  globalLimit,
  ego,
  workers,
  onWorkers,
  projects,
  cases,
  draft,
  edit,
  login,
  onLogin,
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
  const [projectAction, setProjectAction] = useState<ProjectAction | null>(null)
  const [collapsed, setCollapsed] = useState(() => {
    const path = projectPath(projects, destination?.projectId ?? '')
    return readCollapsed().filter((id) => !path.some((p) => p.id === id))
  })
  const effectiveWorkers = Math.min(workers, globalLimit)
  useEffect(() => {
    const target =
      destination?.kind === 'case' ? destination.caseId : destination?.kind === 'project' ? destination.projectId : ''
    if (!target) return
    const row = document.querySelector<HTMLElement>('[data-' + destination?.kind + '="' + CSS.escape(target) + '"]')
    row?.scrollIntoView({ block: 'nearest' })
    row?.querySelector<HTMLButtonElement>('.project-toggle,.case-link')?.focus({ preventScroll: true })
  }, [destination])
  const [foldedMatches, setFoldedMatches] = useState<string[]>([])
  const tree = useMemo(() => projectTree(projects, cases, query), [projects, cases, query])
  const options = useMemo(() => [{ value: 'root', label: '未分组' }, ...projectOptions(projects)], [projects])
  function updateCollapsed(ids: string[]) {
    setCollapsed(ids)
    localStorage.setItem('midscene.collapsedProjects', JSON.stringify(ids))
  }
  function toggle(id: string) {
    const searchMode = !!query.trim()
    const old = searchMode ? foldedMatches : collapsed
    const next = old.includes(id) ? old.filter((item) => item !== id) : [...old, id]
    if (searchMode) setFoldedMatches(next)
    else updateCollapsed(next)
  }
  function reveal(id: string, groups = projects) {
    const path = projectPath(groups, id)
    updateCollapsed(collapsed.filter((item) => !path.some((p) => p.id === item)))
    setQuery('')
  }
  const checkedIDs = new Set(checked)
  let yamlTarget = ''
  if (draft?.mode === 'yaml') {
    try {
      yamlTarget = parseYaml(draft.yaml).url
    } catch {
      /* Errors appear below the YAML editor. */
    }
  }
  const count = tree.ids.filter((id) => checkedIDs.has(id)).length
  const recent = new Map<string, CaseResult>()
  for (const run of current ? [current, ...history] : history) {
    if (run.smoke) continue
    for (const c of run.cases) if (!recent.has(c.id)) recent.set(c.id, c)
  }
  async function persist(row: TestCase, change = login) {
    if (saving) return
    setSaving(true)
    try {
      const saved = await onSave(row, change)
      reveal(saved.projectID || '')
    } catch (e) {
      onError(e)
    } finally {
      setSaving(false)
    }
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || document.querySelector('[role=dialog],[role=alertdialog]')) return
      if (e.key.toLowerCase() === 'f' && !e.defaultPrevented) {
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
    onLogin(null)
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
      onLogin(null)
      edit(next.cases[0] ?? null)
    } catch (e) {
      onError(e)
    }
  }
  const select = (ids: string[], value: boolean) => {
    const targets = new Set(ids)
    onCheck((old) => (value ? [...new Set([...old, ...ids])] : old.filter((id) => !targets.has(id))))
  }
  const editingProject = projectAction && 'project' in projectAction ? projectAction.project : null
  const newCase = (id = draft?.projectID || '') => request({ ...fresh, projectID: id })
  return (
    <main className="workspace-layout">
      <section className="surface list-panel project-list" aria-label="用例列表">
        <div className="list-top">
          <h2>
            用例 <span className="total-count">{cases.length}</span>
          </h2>
          <Button
            size="xs"
            className="ml-auto"
            variant="ghost"
            aria-label="新建项目组"
            onClick={() => setProjectAction({ type: 'new', parentID: '' })}
            disabled={saving || busy}
          >
            <FolderPlus data-icon="inline-start" />
            项目组
          </Button>
          <Button size="xs" variant="outline" onClick={() => newCase()} disabled={saving}>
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
            placeholder="搜索项目组或用例"
            onChange={(e) => {
              setQuery(e.target.value)
              setFoldedMatches([])
            }}
          />
          {!query && <kbd>⌘ F</kbd>}
        </div>
        <div className="all-row">
          <Checkbox
            id="select-all"
            disabled={!tree.ids.length}
            checked={count > 0 && count === tree.ids.length}
            indeterminate={count > 0 && count < tree.ids.length}
            onCheckedChange={(value) => select(tree.ids, value)}
          />
          <label htmlFor="select-all">全选</label>
          {checked.length > 0 && (
            <button className="clear-selection" aria-label={`清空已选 (${checked.length})`} onClick={() => onCheck([])}>
              清空
            </button>
          )}
          {checked.length > 0 && (
            <button
              className="clear-selection"
              disabled={busy || saving}
              onClick={() => setProjectAction({ type: 'move', ids: checked })}
            >
              移动
            </button>
          )}
          <WorkerInput key={ego ? 'ego' : 'chromium'} workers={workers} onWorkers={onWorkers} busy={busy} />
        </div>
        <div className="case-rows project-tree">
          <CaseTree
            root={tree}
            recent={recent}
            current={draft?.id}
            checked={checkedIDs}
            select={select}
            collapsed={query.trim() ? foldedMatches : collapsed}
            toggle={toggle}
            request={request}
            newCase={newCase}
            manage={setProjectAction}
            saving={saving}
            busy={busy}
          />
          {!tree.children.length && !tree.cases.length && (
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
                : `已选 ${checked.length} 条 · ${effectiveWorkers > 1 ? `最多并行 ${Math.min(effectiveWorkers, checked.length)} 条` : '顺序执行'}`
              : '未勾选时运行当前用例'}
            {workers > globalLimit && <small className="worker-cap">全局上限 {globalLimit} 条，可在 Agent 接入中调整</small>}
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
                  disabled={!draft.name || saving || busy}
                  onClick={() => {
                    onCheck([])
                    void persist({ ...draft, id: '', name: draft.name + ' 副本', hasLogin: false }, null)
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
                  <div className="case-target-title project-field">
                    <FieldLabel htmlFor="case-name">用例名称</FieldLabel>
                    <Picker
                      label="所属项目组"
                      value={draft.projectID || 'root'}
                      options={options}
                      onChange={(value) => edit({ ...draft, projectID: value === 'root' ? '' : value })}
                      disabled={busy || saving}
                    />
                  </div>
                  <Input
                    ref={name}
                    id="case-name"
                    placeholder="填写用例名称"
                    value={draft.name}
                    onChange={(e) => edit({ ...draft, name: e.target.value })}
                  />
                </Field>
                <Field>
                  <div className="case-target-title">
                    <FieldLabel htmlFor="case-url">目标网址{yamlTarget && <span>YAML</span>}</FieldLabel>
                    <LoginEditor
                      url={yamlTarget || draft.url}
                      savedURL={cases.find((c) => c.id === draft.id && c.hasLogin)?.url ?? ''}
                      change={login}
                      onChange={onLogin}
                      disabled={saving || busy}
                    />
                  </div>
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
              <Button onClick={() => newCase()}>新建用例</Button>
            </Empty>
          </section>
        )}
        <Results key={current?.id} run={current} onHistory={onHistory} onSmoke={onSmoke} headless={headless} />
      </div>
      {projectAction && (
        <ProjectDialog
          key={projectAction.type}
          action={projectAction}
          projects={projects}
          setAction={setProjectAction}
          refresh={onRefresh}
          canDelete={
            !!editingProject &&
            editingProject.id !== draft?.projectID &&
            !projects.some((p) => p.parentID === editingProject.id) &&
            !cases.some((c) => c.projectID === editingProject.id)
          }
          onNewCase={(id) => {
            setProjectAction(null)
            newCase(id)
          }}
          onComplete={(id, data) => {
            if (projectAction.type === 'move' && draft && projectAction.ids.includes(draft.id)) {
              const saved = data.cases.find((c) => c.id === draft.id)
              if (saved) edit(dirty ? { ...draft, projectID: id } : saved)
            }
            reveal(id, data.projects)
          }}
        />
      )}
      {confirm && (
        <Confirm
          title={confirm === 'delete' ? (draft?.id ? '删除此用例？' : '放弃新建用例？') : '放弃未保存的更改？'}
          description={
            confirm === 'delete'
              ? draft?.hasLogin
                ? '同时移除钥匙串中的网站账号和密码。已有的运行记录仍会保留。'
                : '移除当前用例后，已有的运行记录仍会保留。'
              : '切换用例将丢失当前修改。'
          }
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
