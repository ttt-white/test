import { deleteCase, errorText } from '@/desktop'
import { newAPI } from '@/lib/api'
import { workerLimit } from '@/lib/concurrency'
import { batchResults } from '@/lib/evidence'
import { projectOptions, projectPath, projectTree, readCollapsed } from '@/lib/projects'
import type { CaseResult, LatestCase, LoginChange, Project, Run, SearchHit, TestCase, Workspace } from '@/mygo'
import {
  Braces,
  ClipboardList,
  Copy,
  Download,
  FilePenLine,
  FilePlus2,
  FolderPlus,
  Globe,
  Import,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { parseYaml } from '../../e2e/yaml'
import { CaseTools } from './CaseTools'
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

const APIEditor = lazy(() => import('./APIEditor'))
const APIImportDialog = lazy(() => import('./APIImportDialog'))
const CaseFileDialog = lazy(() => import('./CaseFileDialog'))
interface Props {
  suites: NonNullable<Workspace['suites']>
  environments: NonNullable<Workspace['environments']>
  apiEnvironment: string
  onAPIEnvironment: (id: string) => void
  onNotice: (text: string) => void
  apiOnly: boolean
  shared: NonNullable<Workspace['sharedSteps']>
  destination?: SearchHit | undefined
  globalLimit: number
  ego: boolean
  workers: number
  onWorkers: (n: number) => void
  projects: Project[]
  visibleProjects: Project[]
  otherDraftProject: string
  copyVersion: ((row: TestCase) => void) | null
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
  latest: LatestCase[]
  onSuite: () => void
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
  suites,
  environments,
  apiEnvironment,
  onAPIEnvironment,
  onNotice,
  apiOnly,
  shared,
  destination,
  globalLimit,
  ego,
  workers,
  onWorkers,
  projects,
  visibleProjects,
  otherDraftProject,
  copyVersion,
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
  latest,
  onSuite,
  onError,
  onHistory,
  onSmoke,
  headless,
  busy,
}: Props) {
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [confirm, setConfirm] = useState<'delete' | TestCase | null>(null)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [fileAction, setFileAction] = useState<'import' | 'export'>()
  const [importProject, setImportProject] = useState<string>()
  const search = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const [projectAction, setProjectAction] = useState<ProjectAction | null>(null)
  const collapsedKey = apiOnly ? 'midscene.api.collapsedProjects' : 'midscene.collapsedProjects'
  const [collapsed, setCollapsed] = useState(() => {
    const path = projectPath(projects, destination?.projectId ?? '')
    return readCollapsed(collapsedKey).filter((id) => !path.some((p) => p.id === id))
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
  const showSelected = selectedOnly && checked.length > 0
  const tree = useMemo(() => {
    const ids = new Set(checked)
    return showSelected
      ? projectTree(
          visibleProjects,
          cases.filter((c) => ids.has(c.id)),
        )
      : projectTree(visibleProjects, cases, query)
  }, [visibleProjects, cases, query, showSelected, checked])
  const options = useMemo(() => [{ value: 'root', label: '未分组' }, ...projectOptions(projects)], [projects])
  function updateCollapsed(ids: string[]) {
    setCollapsed(ids)
    localStorage.setItem(collapsedKey, JSON.stringify(ids))
  }
  function toggle(id: string) {
    const searchMode = !!query.trim() || showSelected
    const old = searchMode ? foldedMatches : collapsed
    const next = old.includes(id) ? old.filter((item) => item !== id) : [...old, id]
    if (searchMode) setFoldedMatches(next)
    else updateCollapsed(next)
  }
  function reveal(id: string, groups = projects) {
    const path = projectPath(groups, id)
    updateCollapsed(collapsed.filter((item) => !path.some((p) => p.id === item)))
    setSelectedOnly(false)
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
  // During execution group rows within one batch before choosing the newest
  // result. A pinned report can be older than the most recent completed run.
  for (const run of history) {
    if (run.smoke) continue
    for (const [id, result] of batchResults(run.cases)) if (!recent.has(id)) recent.set(id, result)
  }
  for (const row of latest) {
    const id = row.case.baseID || row.case.id
    if (!recent.has(id)) recent.set(id, row.case)
  }
  if (current && !current.smoke) {
    for (const [id, result] of batchResults(current.cases)) if (!recent.has(id)) recent.set(id, result)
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
      setSelectedOnly(false)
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
  function deletionNotice() {
    if (!draft?.id) return '尚未保存的内容将被丢弃。'
    const names = suites.filter((suite) => suite.caseIDs.includes(draft.id)).map((suite) => suite.name)
    const effects = draft.hasLogin ? '同时移除钥匙串中的网站账号和密码。' : ''
    const history = effects + '已有的运行记录仍会保留。'
    if (!names.length) return history
    const list = names
      .slice(0, 3)
      .map((name) => '「' + name + '」')
      .join('、')
    return list + (names.length > 3 ? '等 ' : '共 ') + names.length + ' 个套件会出现失效用例，移除失效项后才能运行。' + history
  }
  async function remove() {
    if (!draft) return
    try {
      if (draft.id) {
        await deleteCase(draft.id)
        onCheck((v) => v.filter((x) => x !== draft.id))
      }
      await onRefresh()
      onLogin(null)
      edit(null)
    } catch (e) {
      onError(e)
    }
  }
  const select = (ids: string[], value: boolean) => {
    const targets = new Set(ids)
    onCheck((old) => (value ? [...new Set([...old, ...ids])] : old.filter((id) => !targets.has(id))))
  }
  const editingProject = projectAction && 'project' in projectAction ? projectAction.project : null
  const newCase = (id = draft?.projectID || '') =>
    request({ ...fresh, projectID: id, ...(apiOnly ? { mode: 'api', api: newAPI() } : {}) })
  async function afterCaseImport(firstID: string, message: string) {
    // The write has already succeeded. A failed refresh should never offer
    // to resubmit the same import, or replace a draft or pending login.
    try {
      const data = await onRefresh()
      // A portable file can mix web and API cases. Only open a newly imported
      // row from this menu, even when the first row belongs to the other one.
      const existing = new Set(cases.map((c) => c.id))
      const first = firstID && data.cases.find((c) => (c.mode === 'api') === apiOnly && !existing.has(c.id))
      if (first) {
        reveal(first.projectID || '', data.projects)
        if (!dirty) {
          onCheck([])
          open(first)
        }
        requestAnimationFrame(() => {
          document.querySelector('[data-case="' + CSS.escape(first.id) + '"]')?.scrollIntoView({ block: 'nearest' })
        })
      } else if (firstID) {
        message += apiOnly ? ' · 请在「测试用例」查看' : ' · 请在「接口测试」查看'
      }
      onNotice(message + (dirty ? ' · 已保留当前编辑' : ''))
    } catch (e) {
      onError(message + '，刷新列表失败，请重新打开工作台。' + errorText(e))
    }
  }
  return (
    <main className="workspace-layout">
      <section className="surface list-panel project-list" aria-label={apiOnly ? '接口列表' : '用例列表'}>
        <div className="list-top">
          <h2>
            {apiOnly ? '接口' : '用例'} <span className="total-count">{cases.length}</span>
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
        <div className="case-file-actions">
          {apiOnly && (
            <Button size="xs" variant="secondary" onClick={() => setImporting(true)} disabled={busy || saving}>
              <Import data-icon="inline-start" />
              导入接口
            </Button>
          )}
          <Button size="xs" variant="outline" onClick={() => setFileAction('import')} disabled={busy || saving}>
            <Upload data-icon="inline-start" />
            导入用例
          </Button>
          <Button size="xs" variant="outline" onClick={() => setFileAction('export')} disabled={busy || saving || !cases.length}>
            <Download data-icon="inline-start" />
            导出用例
          </Button>
        </div>
        <div className="search-box">
          <Search />
          <Input
            type="search"
            ref={search}
            value={showSelected ? '' : query}
            aria-label="搜索用例"
            placeholder={apiOnly ? '搜索名称、方法或路径' : '搜索名称、网址或步骤'}
            onChange={(e) => {
              setSelectedOnly(false)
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
            <button
              className="clear-selection"
              aria-label={`清空已选 (${checked.length})`}
              onClick={() => {
                setSelectedOnly(false)
                onCheck([])
              }}
            >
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
          <WorkerInput key={apiOnly ? 'api' : ego ? 'ego' : 'chromium'} workers={workers} onWorkers={onWorkers} busy={busy} />
        </div>
        {!!checked.length && (
          <div className="selection-summary">
            <Button
              variant="ghost"
              size="xs"
              aria-pressed={showSelected}
              onClick={() => {
                setFoldedMatches([])
                setSelectedOnly(!showSelected)
              }}
            >
              {showSelected ? '返回全部用例' : '查看全部已选'} · {checked.length}
            </Button>
            {checked.length > count && <span>隐藏 {checked.length - count}</span>}
            <Button variant="outline" size="xs" disabled={busy || saving} onClick={onSuite}>
              保存为套件
            </Button>
          </div>
        )}
        <div className="case-rows project-tree">
          <CaseTree
            apiOnly={apiOnly}
            root={tree}
            recent={recent}
            current={draft?.id}
            checked={checkedIDs}
            select={select}
            collapsed={query.trim() || showSelected ? foldedMatches : collapsed}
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
                <EmptyMedia variant="icon">{apiOnly ? <Braces /> : <ClipboardList />}</EmptyMedia>
                <EmptyTitle>{query ? '没有匹配的用例' : apiOnly ? '暂无接口' : '暂无用例'}</EmptyTitle>
                <EmptyDescription>
                  {query ? '试试其他名称或网址' : apiOnly ? '新建请求或导入接口文档' : '新建或从文件导入测试用例'}
                </EmptyDescription>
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
            {workers > globalLimit && <small className="worker-cap">全局上限 {globalLimit} 条，可在运行设置中调整</small>}
          </span>
        </div>
      </section>
      <div className="detail-column">
        {draft ? (
          <section className="surface editor-panel">
            <div className="panel-heading">
              <h2>
                <FilePenLine />
                {apiOnly ? (draft.id ? '接口详情' : '新建接口') : draft.id ? '用例详情' : '新建用例'}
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
              <div className={draft.mode === 'api' ? 'api-meta' : 'case-meta'}>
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
                {draft.mode !== 'api' && (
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
                )}
              </div>
              <CaseTools
                copyVersion={copyVersion}
                loginPending={!!login}
                draft={draft}
                edit={edit}
                shared={shared}
                refresh={onRefresh}
                ego={ego}
                busy={busy || saving}
              />
              {apiOnly ? (
                <Suspense fallback={null}>
                  <APIEditor
                    draft={draft}
                    edit={edit}
                    request={draft.api ?? newAPI()}
                    environments={environments}
                    environment={apiEnvironment}
                    setEnvironment={onAPIEnvironment}
                    busy={busy || saving}
                  />
                </Suspense>
              ) : (
                <StepEditor
                  ego={ego}
                  draft={draft}
                  edit={edit}
                  latest={latest.find((r) => (r.case.baseID || r.case.id) === draft.id)}
                  onError={onError}
                />
              )}
            </FieldGroup>
          </section>
        ) : (
          <section className="surface">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">{apiOnly ? <Braces /> : <FilePlus2 />}</EmptyMedia>
                <EmptyTitle>{apiOnly ? '创建第一个接口' : '创建第一条用例'}</EmptyTitle>
                <EmptyDescription>
                  {apiOnly
                    ? '手动填写请求地址和参数，或从 OpenAPI、Swagger 文档批量导入。'
                    : '输入网址、操作步骤和预期结果即可开始。'}
                </EmptyDescription>
              </EmptyHeader>
              <Button onClick={() => newCase()}>{apiOnly ? '新建接口' : '新建用例'}</Button>
            </Empty>
          </section>
        )}
        <Results api={apiOnly} key={current?.id} run={current} onHistory={onHistory} onSmoke={onSmoke} headless={headless} />
      </div>
      {fileAction && (
        <Suspense fallback={null}>
          <CaseFileDialog
            action={fileAction}
            apiOnly={apiOnly}
            source={{ cases, projects, sharedSteps: shared }}
            currentID={draft?.id || ''}
            checked={checked}
            dirty={dirty}
            onNotice={onNotice}
            onImported={afterCaseImport}
            close={() => setFileAction(undefined)}
          />
        </Suspense>
      )}
      {apiOnly && importing && (
        <Suspense fallback={null}>
          <APIImportDialog
            projects={projects}
            projectID={
              importProject !== undefined && (!importProject || projects.some((p) => p.id === importProject))
                ? importProject
                : draft?.projectID || ''
            }
            close={() => setImporting(false)}
            onImport={({ firstID, added, skipped, pending }, project) => {
              setImportProject(project)
              return afterCaseImport(firstID, `已导入 ${added} 个接口 · 跳过 ${skipped} 个 · 待补充 ${pending} 个`)
            }}
          />
        </Suspense>
      )}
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
            editingProject.id !== otherDraftProject &&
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
          description={confirm === 'delete' ? deletionNotice() : '切换用例将丢失当前修改。'}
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
