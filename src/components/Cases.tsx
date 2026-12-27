import { deleteCase, errorText } from '@/desktop'
import { newAPI } from '@/lib/apiSummary'
import { workerLimit } from '@/lib/concurrency'
import { batchResults } from '@/lib/evidence'
import { credentialStore, shortcutKey } from '@/lib/platform'
import { projectOptions, projectPath, projectTree, readCollapsed } from '@/lib/projects'
import { sourceScopeLabel, sourceScopes, type SourceSettings } from '@/lib/projectSources'
import { useAction } from '@/lib/useAction'
import { useLayoutSizes } from '@/lib/useLayoutSizes'
import { useYaml } from '@/lib/useYaml'
import { cn } from '@/lib/utils'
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
  Maximize2,
  Minimize2,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { CaseTools } from './CaseTools'
import { CaseTree } from './CaseTree'
import { LoginEditor } from './LoginEditor'
import type { ProjectAction } from './ProjectDialog'
import { EmptyInspector } from './WorkspaceLayout'

import { Confirm, IconButton, Picker, Status } from './shared'
import { StepEditor } from './StepEditor'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Field, FieldGroup, FieldLabel } from './ui/field'
import { Input } from './ui/input'
import { Separator } from './ui/separator'

const ProjectDialog = lazy(() => import('./ProjectDialog').then((m) => ({ default: m.ProjectDialog })))
const Results = lazy(() => import('./Results').then((m) => ({ default: m.Results })))
const Execution = lazy(() => import('./Execution'))
const APIEditor = lazy(() => import('./APIEditor'))
const APIImportDialog = lazy(() => import('./APIImportDialog'))
const BatchMetadata = lazy(() => import('./BatchMetadata'))
const CaseFileDialog = lazy(() => import('./CaseFileDialog'))
interface Props {
  onRunCases: (ids: string[]) => void
  onSelectResult: (id: string) => void
  onRetry: (run: Run, id?: string) => void
  onDraft: (id: string) => void
  onAnalyze: (id: string) => void
  missingRuntime: string[]
  runtimeChecked: boolean
  suites: NonNullable<Workspace['suites']>
  environments: NonNullable<Workspace['environments']>
  apiEnvironment: string
  onAPIEnvironment: (id: string) => void
  onNotice: (text: string) => void
  apiOnly: boolean
  workspace: Workspace
  destination?: SearchHit | undefined
  globalLimit: number
  ego: boolean
  workers: number
  onWorkers: (n: number) => void
  projects: Project[]
  sources: SourceSettings
  visibleProjects: Project[]
  otherDraftProject: string
  copyVersion: ((row: TestCase) => void) | null
  cases: TestCase[]
  draft: TestCase | null
  session: number
  openDraft: (c: TestCase | null) => void
  edit: (c: TestCase) => void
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
export function WorkerInput({ workers, onWorkers, busy }: Pick<Props, 'workers' | 'onWorkers' | 'busy'>) {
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
  onRunCases,
  onSelectResult,
  onRetry,
  onDraft,
  onAnalyze,
  missingRuntime,
  runtimeChecked,
  suites,
  environments,
  apiEnvironment,
  onAPIEnvironment,
  onNotice,
  apiOnly,
  workspace,
  destination,
  globalLimit,
  ego,
  workers,
  onWorkers,
  projects,
  sources,
  visibleProjects,
  otherDraftProject,
  copyVersion,
  cases,
  draft,
  session,
  openDraft,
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
  const [section, setSection] = useState(destination?.kind === 'case' ? 'edit' : 'list')
  const [focus, setFocus] = useState(false)
  const [inspection, setInspection] = useState<{ id: string; caseID: string }>()
  const [panelClosed, setPanelClosed] = useState(() => localStorage.getItem('midscene.panel') === 'closed')
  const [expanded, setExpanded] = useState(false)
  const layout = useLayoutSizes()
  const key = apiOnly ? 'api' : 'web'
  const [selectedOnly, setSelectedOnly] = useState(() => !destination && sessionStorage.getItem(key + '.selected') === 'true')
  const [query, setQuery] = useState(() => (destination ? '' : (sessionStorage.getItem(key + '.search') ?? '')))
  const [status, setStatus] = useState(() => (destination ? '' : (sessionStorage.getItem(key + '.status') ?? '')))
  const [kind, setKind] = useState(() => (destination ? '' : (sessionStorage.getItem(key + '.kind') ?? '')))
  const deferredQuery = useDeferredValue(query)
  function togglePanel() {
    setExpanded(false)
    setPanelClosed(!panelClosed)
    localStorage.setItem('midscene.panel', panelClosed ? 'open' : 'closed')
  }
  useEffect(() => {
    sessionStorage.setItem(key + '.search', query)
    sessionStorage.setItem(key + '.status', status)
    sessionStorage.setItem(key + '.kind', kind)
    sessionStorage.setItem(key + '.selected', String(selectedOnly))
  }, [key, query, status, kind, selectedOnly])
  const [confirm, setConfirm] = useState<'delete' | TestCase | null>(null)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [batch, setBatch] = useState(false)
  const [fileAction, setFileAction] = useState<'import' | 'export'>()
  const [importProject, setImportProject] = useState<string>()
  const search = useRef<HTMLInputElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const [projectAction, setProjectAction] = useState<ProjectAction | null>(null)
  const scopes = useMemo(() => sourceScopes(projects, sources), [projects, sources])
  const collapsedKey = apiOnly ? 'midscene.api.collapsedProjects' : 'midscene.collapsedProjects'
  const [collapsed, setCollapsed] = useState(() => {
    const path = projectPath(projects, destination?.projectId ?? '')
    return readCollapsed(collapsedKey).filter((id) => !path.some((p) => p.id === id))
  })
  const effectiveWorkers = Math.min(workers, globalLimit)
  const [foldedMatches, setFoldedMatches] = useState<string[]>([])
  const showSelected = selectedOnly && checked.length > 0
  const checkedIDs = useMemo(() => new Set(checked), [checked])
  const recent = useMemo(() => {
    const map = new Map<string, CaseResult>()
    for (const run of history) {
      if (run.smoke) continue
      for (const [id, result] of batchResults(run.cases)) if (!map.has(id)) map.set(id, result)
    }
    for (const row of latest) {
      const id = row.case.baseID || row.case.id
      if (!map.has(id)) map.set(id, row.case)
    }
    if (current && !current.smoke) for (const [id, result] of batchResults(current.cases)) if (!map.has(id)) map.set(id, result)
    return map
  }, [history, latest, current])
  const filterResults = status && !showSelected ? recent : null
  const selectedIDs = showSelected ? checkedIDs : null
  const tree = useMemo(() => {
    if (selectedIDs)
      return projectTree(
        visibleProjects,
        cases.filter((c) => selectedIDs.has(c.id)),
        '',
        true,
      )
    const matches =
      kind || status
        ? cases.filter((c) => {
            const result = filterResults?.get(c.id)?.status ?? 'idle'
            return (!kind || kind === c.mode) && (!status || status === result || (status === 'running' && result === 'pending'))
          })
        : cases
    return projectTree(visibleProjects, matches, deferredQuery, !!kind || !!status)
  }, [visibleProjects, cases, deferredQuery, kind, status, selectedIDs, filterResults])
  const isFiltering = !!deferredQuery.trim() || !!kind || !!status || showSelected
  const filter = showSelected ? 'selected' : [deferredQuery, kind, status].join('|')
  const count = useMemo(() => tree.ids.reduce((sum, id) => sum + Number(checkedIDs.has(id)), 0), [tree, checkedIDs])
  const yaml = useYaml(draft?.mode === 'yaml', onError)
  const lastResult = useMemo(() => latest.find((r) => (r.case.baseID || r.case.id) === draft?.id), [latest, draft?.id])
  const loginURL = useMemo(() => cases.find((c) => c.id === draft?.id && c.hasLogin)?.url ?? '', [cases, draft?.id])
  const options = useMemo(() => [{ value: 'root', label: '未分组' }, ...projectOptions(projects)], [projects])
  function updateCollapsed(ids: string[]) {
    setCollapsed(ids)
    localStorage.setItem(collapsedKey, JSON.stringify(ids))
  }
  function toggle(id: string) {
    const searchMode = isFiltering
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
    setStatus('')
    setKind('')
  }
  let yamlTarget = ''
  if (draft?.mode === 'yaml') {
    try {
      yamlTarget = yaml?.parse(draft.yaml).url ?? ''
    } catch {
      /* Errors appear below the YAML editor. */
    }
  }
  async function persist(row: TestCase, change = login) {
    if (saving) return
    setSaving(true)
    try {
      const saved = await onSave(row, change)
      if (!row.id || !cases.some((item) => item.id === saved.id && item.projectID === saved.projectID))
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
        setFocus(false)
        setSection('list')
        requestAnimationFrame(() => {
          search.current?.focus()
          search.current?.select()
        })
      }
      if (e.key.toLowerCase() === 's' && draft) {
        e.preventDefault()
        if (dirty && !busy) void persist(draft)
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  })
  function inspect(c: TestCase) {
    setSection('edit')
    setExpanded(false)
    if (!apiOnly) {
      const active = history.find((run) => run.cases.some((row) => (row.baseID || row.id) === c.id))
      const saved = latest.find((row) => (row.case.baseID || row.case.id) === c.id)
      const id = active?.id || saved?.runID || ''
      onSelectResult(id)
      setInspection({ id, caseID: c.id })
    }
  }
  function open(c: TestCase) {
    openDraft(c)
    inspect(c)
    if (!c.id) {
      onCheck([])
      setSelectedOnly(false)
      setQuery('')
      requestAnimationFrame(() => name.current?.focus())
    }
  }
  function request(c: TestCase) {
    if (draft?.id === c.id && c.id) {
      inspect(c)
      return
    }
    if (dirty) {
      setConfirm(c)
      return
    }
    open(c)
  }
  function deletionNotice() {
    if (!draft?.id) return '尚未保存的内容将被丢弃。'
    const names = suites.filter((suite) => suite.caseIDs.includes(draft.id)).map((suite) => suite.name)
    const effects = draft.hasLogin ? `同时移除${credentialStore}中的网站账号和密码。` : ''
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
      openDraft(null)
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
      } else if (firstID && apiOnly) {
        message += ' · 请在「端到端测试」查看'
      }
      onNotice(message + (dirty ? ' · 已保留当前编辑' : ''))
    } catch (e) {
      onError(message + '，刷新列表失败，请重新打开工作台。' + errorText(e))
    }
  }
  const treeToggle = useAction(toggle),
    treeRequest = useAction(request),
    treeNew = useAction(newCase),
    treeSelect = useAction(select)
  const switchSection = useAction((next: string) => {
    setSection(next)
    setExpanded(false)
    if (next === 'log') setPanelClosed(false)
  })
  const inspectStep = useAction(() => {
    switchSection('inspect')
    if (current) onSelectResult(current.id)
  })
  const changePanel = useAction(togglePanel)
  const expandPanel = useAction(() => {
    setPanelClosed(false)
    setExpanded(!expanded)
  })
  return (
    <main
      className={cn(
        'workspace-layout',
        !apiOnly && 'e2e-workspace',
        !apiOnly && focus && 'focus-edit',
        !apiOnly && panelClosed && 'console-closed',
        !apiOnly && expanded && 'console-expanded',
      )}
      style={apiOnly ? undefined : layout.style}
      data-section={section}
    >
      {!apiOnly && (
        <div className="pane-switch" role="group" aria-label="工作区分区">
          {[
            ['list', '用例'],
            ['edit', '编辑'],
            ['inspect', '检查器'],
            ['log', '执行'],
          ].map(([value, label]) => (
            <Button key={value} size="xs" variant="ghost" aria-pressed={section === value} onClick={() => switchSection(value!)}>
              {label}
            </Button>
          ))}
        </div>
      )}
      {!apiOnly && layout.divider('tree')}
      {!apiOnly && layout.divider('inspector')}
      {!apiOnly && layout.divider('console')}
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
          {!query && <kbd>{shortcutKey} F</kbd>}
        </div>
        {!apiOnly && (
          <div className="tree-filters">
            <select
              aria-label="筛选运行状态"
              value={showSelected ? '' : status}
              onChange={(e) => {
                setStatus(e.target.value)
                setSelectedOnly(false)
                setFoldedMatches([])
              }}
            >
              <option value="">全部状态</option>
              <option value="passed">通过</option>
              <option value="failed">失败</option>
              <option value="running">运行中</option>
              <option value="idle">未执行</option>
            </select>
            <select
              aria-label="筛选用例类型"
              value={showSelected ? '' : kind}
              onChange={(e) => {
                setKind(e.target.value)
                setSelectedOnly(false)
                setFoldedMatches([])
              }}
            >
              <option value="">全部类型</option>
              <option value="ai">AI 操作</option>
              <option value="script">脚本</option>
              <option value="yaml">YAML</option>
            </select>
          </div>
        )}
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
          {apiOnly ? (
            <WorkerInput key="api" workers={workers} onWorkers={onWorkers} busy={busy} />
          ) : (
            <span className="match-count">
              {tree.ids.length} 条{isFiltering ? '匹配' : ''}
            </span>
          )}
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
            <Button
              size="xs"
              variant="ghost"
              aria-label="批量编辑用例属性"
              title={dirty && draft && checkedIDs.has(draft.id) ? '请先保存当前编辑的用例' : '批量编辑用例属性'}
              disabled={busy || saving || !!(dirty && draft && checkedIDs.has(draft.id))}
              onClick={() => setBatch(true)}
            >
              属性
            </Button>
            <Button variant="outline" size="xs" disabled={busy || saving} onClick={onSuite}>
              保存为套件
            </Button>
          </div>
        )}
        <CaseTree
          scopes={scopes}
          filter={filter}
          destination={destination}
          run={onRunCases}
          apiOnly={apiOnly}
          root={tree}
          recent={recent}
          current={draft?.id}
          checked={checkedIDs}
          select={treeSelect}
          collapsed={isFiltering ? foldedMatches : collapsed}
          toggle={treeToggle}
          request={treeRequest}
          newCase={treeNew}
          manage={setProjectAction}
          saving={saving}
          busy={busy}
        />
        {!tree.children.length && !tree.cases.length && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">{apiOnly ? <Braces /> : <ClipboardList />}</EmptyMedia>
              <EmptyTitle>{isFiltering ? '没有匹配的用例' : apiOnly ? '暂无接口' : '暂无用例'}</EmptyTitle>
              <EmptyDescription>
                {isFiltering ? '试试其他筛选条件' : apiOnly ? '新建请求或导入接口文档' : '新建或从文件导入测试用例'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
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
                {!apiOnly && (
                  <IconButton
                    label={focus ? '退出专注编辑' : '专注编辑'}
                    icon={focus ? Minimize2 : Maximize2}
                    onClick={() => {
                      setSection('edit')
                      setFocus(!focus)
                    }}
                  />
                )}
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
                  title={`保存用例 ${shortcutKey} S`}
                >
                  <Save data-icon="inline-start" />
                  保存
                </Button>
              </div>
            </div>
            <FieldGroup className="case-form" key={session}>
              <div className={draft.mode === 'api' ? 'api-meta' : 'case-meta'}>
                <Field>
                  <div
                    className="case-target-title project-field"
                    title={sourceScopeLabel(scopes, draft.projectID || '') || undefined}
                  >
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
                        savedURL={loginURL}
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
                workspace={workspace}
                shared={workspace.sharedSteps ?? []}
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
                <StepEditor ego={ego} draft={draft} edit={edit} latest={lastResult} onError={onError} />
              )}
            </FieldGroup>
          </section>
        ) : (
          <section className="surface editor-panel">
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
        {apiOnly ? (
          <Suspense fallback={null}>
            <Results api key={current?.id} run={current} onHistory={onHistory} headless={headless} />
          </Suspense>
        ) : current ? (
          <Suspense fallback={null}>
            <Execution
              key={current.id}
              run={current}
              draftID={inspection?.id === current.id ? inspection.caseID : (destination?.caseId ?? '')}
              missing={missingRuntime}
              checked={runtimeChecked}
              onError={onError}
              onHistory={onHistory}
              onAnalyze={onAnalyze}
              onRetry={onRetry}
              onDraft={onDraft}
              onInspect={inspectStep}
              onHold={onSelectResult}
              collapsed={panelClosed}
              toggle={changePanel}
              expanded={expanded}
              expand={expandPanel}
            />
          </Suspense>
        ) : (
          <EmptyInspector
            mode={draft?.mode || 'ai'}
            steps={draft?.steps || ''}
            headless={headless}
            ego={ego}
            missing={missingRuntime}
            checked={runtimeChecked}
            smoke={onSmoke}
            collapsed={panelClosed}
            toggle={togglePanel}
          />
        )}
      </div>
      {batch && (
        <Suspense fallback={null}>
          <BatchMetadata
            rows={cases.filter((c) => checkedIDs.has(c.id))}
            close={() => setBatch(false)}
            done={async (total) => {
              setBatch(false)
              onNotice('已更新 ' + total + ' 条用例的属性')
              try {
                const data = await onRefresh()
                const saved = draft && checkedIDs.has(draft.id) && data.cases.find((c) => c.id === draft.id)
                if (saved && !dirty) edit(saved)
              } catch (e) {
                onNotice('属性已保存，刷新失败 · ' + errorText(e))
              }
            }}
          />
        </Suspense>
      )}
      {fileAction && (
        <Suspense fallback={null}>
          <CaseFileDialog
            action={fileAction}
            apiOnly={apiOnly}
            source={{
              cases: fileAction === 'import' ? workspace.cases : cases,
              projects,
              sharedSteps: workspace.sharedSteps ?? [],
              datasets: workspace.datasets ?? [],
            }}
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
            cases={cases}
            projects={projects}
            projectID={
              importProject !== undefined && (!importProject || projects.some((p) => p.id === importProject))
                ? importProject
                : draft?.projectID || ''
            }
            close={() => setImporting(false)}
            onImport={({ firstID, added, skipped, pending, updated }, project) => {
              setImportProject(project)
              return afterCaseImport(
                firstID,
                `已导入 ${added} 个接口 · 跳过 ${skipped} 个 · 待补充 ${pending} 个${updated ? ' · 更新 ' + updated + ' 个' : ''}`,
              )
            }}
          />
        </Suspense>
      )}
      {projectAction && (
        <Suspense fallback={null}>
          <ProjectDialog
            scopes={scopes}
            sources={sources}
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
        </Suspense>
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
