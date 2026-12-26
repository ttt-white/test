import { Navigation } from '@/components/Navigation'
import { tabLabels, type Tab } from '@/lib/navigation'
import { Cases, WorkerInput } from '@/components/Cases'
const HistoryView = lazy(() => import('@/components/Results').then((m) => ({ default: m.HistoryView })))
import { Confirm, Message, Picker, Segment } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { batchPlan, readWorkerLimits, workerKeys, workerLimit } from '@/lib/concurrency'
import { rowCount } from '@/lib/data'
import { useHistoryPage, useRecent, useRunDetail } from '@/lib/history'
import { caseSection, projectTree, type CaseSection } from '@/lib/projects'
import { cn } from '@/lib/utils'
import { Cpu, EyeOff, Globe, Monitor, MonitorCheck, Network, Play, RefreshCw, Square, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { isTodoExample } from '../e2e/todo'
import { useCaseEditor } from './lib/useCaseEditor'
import { useTaskBoard } from './lib/useTaskBoard'
import { useYaml, localOnly } from './lib/useYaml'
import { ManageRuntime, runtimeError, useRuntime, missingComponents } from './lib/runtime'
import { useAction } from './lib/useAction'
import { defaultEnv, desktop, errorText, library, previewMessage, running, saveCase, setWindowTitle } from './desktop'
import {
  Workbench,
  type LaunchRequest,
  type LoginChange,
  type Run,
  type SearchHit,
  type Suite,

  type TestCase,
  type Workspace,
} from './mygo'

const WorkbenchHelp = lazy(()=> import('@/components/WorkbenchHelp'))
const APIFlows = lazy(() => import('@/components/APIFlows'))
const apiViews = [
  { value: 'flow', label: '调用动线' },
  { value: 'requests', label: '独立接口' },
]
const Presets = lazy(() => import('@/components/Presets').then((m) => ({ default: m.Presets })))
const SuiteEditor = lazy(() => import('@/components/Presets').then((m) => ({ default: m.SuiteEditor })))
const LaunchPreview = lazy(() => import('@/components/Presets').then((m) => ({ default: m.LaunchPreview })))
const Settings = lazy(() => import('@/components/Settings'))
const AgentAccess = lazy(() => import('@/components/AgentAccess'))
const GlobalSearch = lazy(() => import('@/components/GlobalSearch'))
const Drafts = lazy(() => import('@/components/Drafts'))
const TaskCenter = lazy(() => import('@/components/Tasks').then((m) => ({ default: m.TaskCenter })))
const TestAnalysis = lazy(() => import('@/components/Tasks').then((m) => ({ default: m.TestAnalysis })))
const Runtime = lazy(() => import('@/components/Runtime'))
const modes = [
  { value: 'headed', label: '可视化', icon: Monitor },
  { value: 'headless', label: '无头', icon: EyeOff },
  { value: 'ego', label: 'ego lite', icon: Globe },
]
const blank: Workspace = { projects: [], cases: [], providers: [], selected: 'env' }
const Models = lazy(() => import('@/components/Models').then((m) => ({ default: m.Models })))

export default function App() {
  const [dark, setDark] = useState(
    () =>
      (localStorage.getItem('midscene.theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) ===
      'dark',
  )
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem('midscene.caseTab') === 'api' ? 'api' : 'cases'))
  const apiOnly = tab === 'api'
  const casePage = tab === 'cases' || apiOnly
  const [apiView, setAPIView] = useState(() => (sessionStorage.getItem('midscene.api.view') === 'requests' ? 'requests' : 'flow'))
  const [flowPinned, setFlowPinned] = useState('')
  const [flowCase, setFlowCase] = useState('')
  const flowPage = apiOnly && apiView === 'flow'
  const [selectedRun, setSelectedRun] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [destination, setDestination] = useState<SearchHit>()
  const [jump, setJump] = useState(0)
  const [pendingCase, setPendingCase] = useState<SearchHit>()
  const [editedDrafts, setEditedDrafts] = useState<Record<string, TestCase>>({})
  const [modelsOpened, setModelsOpened] = useState(false)
  const [browser, setBrowser] = useState('headed')
  const ego = browser === 'ego'
  const [limits, setLimits] = useState(() => ({
    ...readWorkerLimits(localStorage),
    api: workerLimit(localStorage.getItem('midscene.api.workers')) ?? 1,
  }))
  const [apiEnvironment, setAPIEnvironment] = useState('original')
  const [lib, setLib] = useState(blank)
  const [env, setEnv] = useState(defaultEnv)
  const web = useCaseEditor(lib, 'cases')
  const api = useCaseEditor(lib, 'api')
  const { restore: restoreWeb } = web
  const { restore: restoreAPI } = api
  const editor = apiOnly ? api : web
  const otherEditor = apiOnly ? web : api
  const { draft, setDraft, login, setLogin, checked, setChecked, pinned, dirty, cases } = editor
  const [suiteEditor, setSuiteEditor] = useState<Suite>()
  const [launch, setLaunch] = useState<LaunchRequest>()
  const [error, setError] = useState('')
  const showError = useCallback((e: unknown) => setError(errorText(e)), [])
  const refresh = useCallback(async () => {
    const [data, info] = await Promise.all([library(), desktop ? Workbench.environment() : defaultEnv])
    setLib(data)
    setEnv(info)
    return data
  }, [])
  const [loaded, setLoaded] = useState(false)
  const [help, setHelp] = useState(false)
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState('')
  const {board, setBoard, initialize, finishing} = useTaskBoard(loaded, setNotice, refresh, showError)
  const afterRuntime = useCallback(() => { if (desktop) void Workbench.environment().then(setEnv).catch(showError) }, [showError])
  const runtime = useRuntime(loaded,afterRuntime)
  const recent = useRecent(board.revision, showError, loaded)
  const { page, paginate, locate } = useHistoryPage(board.revision, showError, tab === 'analysis', '', ['history', 'tasks', 'analysis'].includes(tab))
  const history = page.rows
  const fits = (r: Run) => (r.browser === 'api') === apiOnly && !!r.cases[0]?.flow === flowPage
  const sectionRuns = useMemo(() => board.active.filter((r) => (r.browser === 'api') === apiOnly && !!r.cases[0]?.flow === flowPage), [board.active, apiOnly, flowPage])
  const pinnedID = flowPage ? flowPinned : pinned
  const activeRun = pinnedID ? sectionRuns.find((r) => r.id === pinnedID) : sectionRuns[0]
  const focusID = flowCase || web.draft?.id || ''
  const flowResult = flowPage
    ? (recent.flows?.find((s) => s.ref.rowID === focusID) ?? recent.flows?.find((s) => s.ref.caseID === focusID))?.resultID
    : undefined
  const recentID = flowPage ? flowResult || recent.latestFlowID : apiOnly ? recent.latestAPIID : recent.latestWebID
  // Older desktop services only return the single, workspace-wide latest ID.
  const legacyID = !recent.latestWebID && !recent.latestAPIID && !recent.latestFlowID ? recent.latestID : ''
  const resultID = casePage && !activeRun ? flowResult || pinnedID || recentID || legacyID : ''
  const latest = useRunDetail(resultID, board.revision, showError)
  const transitioning = latest===undefined ? finishing.find(run=>run.id===resultID) : undefined
  const current = activeRun ?? transitioning ?? (latest && fits(latest) ? latest : null)
  const [starting, setStarting] = useState(false)
  const active = current && running(current.status) ? current : null
  const busy = starting
  const selection = useMemo(() => new Set(checked), [checked])
  const selectedCases = useMemo(() => checked.length
    ? cases.filter((row) => selection.has(row.id)).map((row) => (draft?.id === row.id ? draft : row))
    : draft
      ? [draft]
      : [], [cases, checked.length, draft, selection])
  const engine = apiOnly ? 'api' : ego ? 'ego' : 'chromium'
  function setConcurrency(n: number) {
    setLimits((prev) => ({ ...prev, [engine]: n }))
    localStorage.setItem(engine === 'api' ? 'midscene.api.workers' : workerKeys[engine], String(n))
  }
  const yaml = useYaml(selectedCases.some((c) => c.mode === 'yaml'), showError)
  const scriptsOnly = selectedCases.length > 0 && selectedCases.every((c) => localOnly(c,yaml))
  const usesSDK = selectedCases.some(c => c.mode==='yaml'||c.mode==='ai')
  const missingRuntime = useMemo(()=>missingComponents(runtime.info,browser,usesSDK,lib.video!=='off'),[runtime.info,browser,usesSDK,lib.video])
  const executionCount = selectedCases.reduce((total, c) => total + rowCount(c.data), 0)
  const plan = batchPlan(executionCount, Math.min(limits[engine], desktop ? board.limit : Infinity))
  // A restored run may use a different limit. Only explicit edits change preferences.
  const workers = limits[engine]
  const egoSpaces = plan.workers
  useEffect(() => {
    if (casePage) sessionStorage.setItem('midscene.caseTab', tab)
    if (apiOnly) sessionStorage.setItem('midscene.api.view', apiView)
  }, [casePage, tab, apiOnly, apiView])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!loaded || e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return
      if (document.querySelector('[role=dialog],[role=alertdialog]')) return
      e.preventDefault()
      setSearchOpen(true)
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [loaded])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('midscene.theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    setWindowTitle()
    let canceled = false
    // Provider detection can start Node. Never hold editing or HTTP tools
    // behind that independent probe on a fresh or offline installation.
    if(desktop)void Workbench.environment().then(info=>{if(!canceled)setEnv(info)}).catch(e=>{if(!canceled)showError(e)})
    void Promise.all([library(),initialize(Math.max(...Object.values(readWorkerLimits(localStorage))))])
      .then(([data, initial]) => {
        if (canceled) return
        setLib(data)
        setBoard(initial)
        const runs = initial.active.filter((r) => running(r.status))
        const webRun = runs.find((r) => r.browser !== 'api')
        const apiRun = runs.find((r) => r.browser === 'api')
        restoreWeb(data, webRun)
        restoreAPI(
          data,
          runs.find((r) => r.browser === 'api' && !r.cases[0]?.flow),
        )
        if (apiRun) {
          const flow = apiRun.cases[0]?.flow
          setAPIView(flow ? 'flow' : 'requests')
          if (flow) {
            setFlowPinned(apiRun.id)
            setFlowCase(flow.ref.rowID)
          }
        }
        if (webRun) setBrowser(webRun.browser || (webRun.headless ? 'headless' : 'headed'))
        if (webRun || apiRun) setTab((prev) => (prev === 'api' && apiRun ? 'api' : webRun ? 'cases' : 'api'))
      })
      .catch((e) => {
        if (!canceled) showError(e)
      })
      .finally(() => {
        if (!canceled) setLoaded(true)
      })
    return () => {
      canceled = true
    }
  }, [showError, restoreWeb, restoreAPI,setBoard,initialize])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [notice])
  function changeTab(next: Tab, anchor = '') {
    if (next === 'api' && tab === 'cases' && web.draft?.id) setFlowCase(web.draft.id)
    setDestination(undefined)
    setTab(next)
    setError('')
    if (['history', 'tasks', 'analysis'].includes(next)) {
      locate(anchor)
      setSelectedRun(anchor)
    }
    if (next === 'runtime' && runtime.job?.status!=='running') void runtime.refresh()
    if (next === 'models') setModelsOpened(true)
    if (['models', 'agent', 'settings', 'environments', 'suites'].includes(next)) void refresh().catch(showError)
  }
  function chooseHit(hit: SearchHit, discard = false) {
    setSearchOpen(false)
    let section: CaseSection = apiOnly ? 'api' : 'cases'
    if (hit.kind === 'case') {
      const row = lib.cases.find((c) => c.id === hit.caseId)
      if (!row) {
        showError('用例已变更，请刷新后再试')
        return
      }
      section = caseSection(row)
      const target = section === 'api' ? api : web
      if (target.draft?.id !== row.id) {
        if (target.dirty && !discard) {
          setPendingCase(hit)
          return
        }
        target.setLogin(null)
        target.setDraft(row)
      }
      const activeResult=board.active.find(run=>run.cases.some(item=>(item.baseID||item.id)===row.id))
      const recentResult=recent.cases.find(result=>(result.case.baseID||result.case.id)===row.id)
      target.setPinned(activeResult?.id || recentResult?.runID || '')
    } else if (hit.kind === 'project' && !editor.projects.some((p) => p.id === hit.projectId)) {
      section = apiOnly ? 'cases' : 'api'
    }
    if (section === 'api' && (hit.kind === 'case' || hit.kind === 'project')) setAPIView('requests')
    if (hit.runId) {
      changeTab(
        board.active.some((r) => r.id === hit.runId) || running(hit.status) || hit.status === 'pending' ? 'tasks' : 'history',
        hit.runId,
      )
    } else changeTab(hit.kind === 'draft' ? 'drafts' : section)
    setDestination(hit)
    setJump((n) => n + 1)
  }
  async function afterReview() {
    const data = await refresh()
    if (!web.dirty) web.setDraft(data.cases.find((c) => c.id === web.draft?.id && c.mode !== 'api') ?? null)
    setError('')
  }
  function track(run: Run) {
    const target = run.browser === 'api' ? api : web
    if (run.cases[0]?.flow) setFlowPinned(run.id)
    else target.setPinned(run.id)
    setSelectedRun(run.id)
    setBoard((old) => ({ ...old, active: [run, ...old.active.filter((r) => r.id !== run.id)] }))
  }
  function openRun(id: string, view: Tab, caseID?: string, step?: number) {
    changeTab(view, id)
    if (caseID) {
      setDestination({
        kind: 'result',
        runId: id,
        caseId: caseID,
        step: step ?? 0,
        title: '',
        field: step ? '失败步骤' : '用例',
        snippet: '',
      })
      setJump((n) => n + 1)
    }
  }
  function selectRun(id: string) {
    setDestination(undefined)
    setSelectedRun(id)
    if (!history.some((r) => r.id === id)) locate(id)
  }
  function changePage(offset: number) {
    setSelectedRun('')
    setDestination(undefined)
    paginate(offset)
  }
  const presetProps = { library: lib, refresh, onNotice: setNotice }
  const taskProps = {
    destination,
    board,
    history,
    selected: selectedRun,
    page,
    paginate: changePage,
    onSelect: selectRun,
    onError: showError,
    onNotice: setNotice,
    onDraft: (id: string) =>
      chooseHit({ kind: 'draft', draftId: id, title: '修复草稿', field: '名称', snippet: '', status: 'pending' }),
    onRetry: (run: Run, id?: string) => setLaunch({ retryID: run.id, ...(id ? { caseIDs: [id] } : {}) }),
    onAnalyze: (id: string) => openRun(id, 'analysis'),
    onTasks: (id: string, caseID?: string, step?: number) => openRun(id, 'tasks', caseID, step),
  }
  async function chooseModel(ref: string) {
    if (!desktop) return
    try {
      await Workbench.selectModel(ref)
      await refresh()
      setError('')
    } catch (e) {
      showError(e)
    }
  }
  async function save(row: TestCase, change: LoginChange | null) {
    const item = { ...row, name: row.name.trim(), url: row.url.trim(), steps: row.steps.trim(), expected: row.expected.trim() }
    if (item.mode === 'yaml') item.url = (await import('./lib/yamlEngine')).parse(item.yaml).url || item.url
    if (!item.name || !item.url) throw new Error('请填写用例名称和目标网址')
    if (item.mode === 'script') {
      if (!(ego ? item.egoScript : item.script).trim()) throw new Error(ego ? '请填写 ego lite 脚本' : '请填写 Playwright 脚本')
    } else if (item.mode === 'ai' && (!item.steps || !item.expected)) throw new Error('请填写操作步骤和预期结果')
    if (!URL.canParse(item.url) || !/^https?:\/\//i.test(item.url) || new URL(item.url).username || new URL(item.url).password)
      throw new Error('请填写不含账号密码的完整 HTTP 或 HTTPS 网址')
    const saved = await saveCase(item, change)
    setLogin(null)
    setDraft(saved)
    await refresh()
    setError('')
    setNotice('用例已保存')
    return saved
  }
  const openRuntime = useAction(() => {
    setHelp(false);setMissing(false);setLaunch(undefined);setSuiteEditor(undefined)
    changeTab('runtime')
  })
  const [webEnvironment,setWebEnvironment] = useState('original')
  async function start(smoke = false, explicit?: string[]) {
    if (busy) return
    setError('')
    if (!desktop && smoke) {
      showError(previewMessage)
      return
    }
    setStarting(true)
    try {
      let ids: string[] = []
      if (!smoke) {
        const selected = explicit ?? checked
        const idSet = explicit ? new Set(explicit) : selection
        const targets = explicit ? cases.filter((c) => idSet.has(c.id)).map((c) => draft?.id === c.id ? draft : c) : selectedCases
        const parser = targets.some((c) => c.mode === 'yaml') ? await import('./lib/yamlEngine') : undefined
        for (const c of targets) if (c.mode === 'yaml') parser?.parse(c.yaml)
        if (desktop && !targets.every((c) => localOnly(c,parser)) && lib.selected === 'env') {
          const info = await Workbench.environment()
          setEnv(info)
          if (!info.ready) {
            if (runtimeError(info.message)) throw Error(info.message)
            setMissing(true)
            return
          }
        }
        const inBatch = draft && selected.includes(draft.id)
        const row = dirty && draft && (!selected.length || inBatch) ? await save(draft, login) : draft
        if (selected.length) {
          const rows = row && inBatch ? cases.map((c) => (c.id === row.id ? row : c)) : cases
          ids = projectTree(lib.projects, rows).ids.filter((id) => idSet.has(id))
        } else if (row) ids = [row.id]
      }
      if (!smoke) {
        setLaunch({
          caseIDs: ids,
          browser: apiOnly ? 'api' : browser,
          workers: explicit ? batchPlan(explicit.length, Math.min(workers,board.limit)).workers : plan.workers,
          environmentID: apiOnly ? apiEnvironment : webEnvironment,
        })
        return
      }
      const result = await Workbench.start(ids, browser, true, 1)
      track(result)
      setTab('cases')
    } catch (e) {
      showError(e)
    } finally {
      setStarting(false)
    }
  }
  const modelOptions = [
    { value: 'env', label: env.ready ? `环境变量 · ${env.name}` : '环境变量' },
    ...lib.providers.flatMap((p) => p.models.map((m) => ({ value: `${p.id}:${m.id}`, label: `${p.name} · ${m.id}` }))),
  ]
  const runLabel =
    apiOnly && executionCount <= 1
      ? '运行接口'
      : checked.length || executionCount > 1
        ? plan.label
        : draft?.mode === 'yaml'
          ? '运行 YAML'
          : scriptsOnly
            ? '运行脚本'
            : '运行用例'
  const runButton = (
    <Button className="run-button" onClick={() => void start()} disabled={starting || !loaded || !selectedCases.length}>
      {starting ? <Spinner /> : <Play fill="currentColor" data-icon="inline-start" />}
      {starting ? '启动中' : runLabel}
    </Button>
  )
  const [collapsed,setCollapsed] = useState(() => localStorage.getItem('midscene.sidebar') === 'collapsed')
  const toggleRail = useAction(() => {localStorage.setItem('midscene.sidebar',collapsed ? 'open':'collapsed');setCollapsed(!collapsed)})
  const theme = useAction(() => setDark(!dark))
  const search = useAction(() => setSearchOpen(true))
  const showHelp = useAction(() => setHelp(true))
  const smoke = useAction(() => void start(true))
  const navigate = useAction(changeTab)
  const runCases = useAction((ids: string[]) => void start(false,ids))
  const selectResult = useAction((id: string) => editor.setPinned(id))
  const showRunHistory=useAction(()=>changeTab('history',current?.id))
  const analyze=useAction(taskProps.onAnalyze)
  const retry=useAction(taskProps.onRetry)
  const review=useAction(taskProps.onDraft)
  const absent=useMemo(()=>missingRuntime.map(item=>item.name),[missingRuntime])
  return (
    <ManageRuntime.Provider value={openRuntime}>
      <div className={cn('app-shell',collapsed && 'rail-collapsed')}>
        <Navigation tab={tab} change={navigate} count={board.active.length} pending={board.pending} collapsed={collapsed} toggle={toggleRail} dark={dark} theme={theme} search={search} help={showHelp} smoke={smoke} busy={busy} loaded={loaded} />
        <div className="work-area">
          <header className={cn('toolbar',tab === 'cases' && 'test-toolbar')}>
            <h1>{tabLabels.get(tab)}</h1>
            <div className="tools">
              {tab === 'cases' && (
                <>
                  <div className="env-picker"><Picker label="运行环境映射" icon={Network} options={[{ value:'original',label:'用例原址' }, ...(lib.environments ?? []).map((e) => ({ value:e.id,label:e.name }))]} value={webEnvironment} onChange={setWebEnvironment} disabled={busy} /></div>
                  <div className="model-picker">
                    {scriptsOnly ? (
                      <span className="model-free">
                        <MonitorCheck />
                        免模型
                      </span>
                    ) : (
                      <Picker
                        label="运行模型"
                        icon={Cpu}
                        options={modelOptions}
                        value={lib.selected}
                        onChange={(ref) => void chooseModel(ref)}
                        disabled={busy}
                        extra={
                          lib.selected === 'env' && !env.ready ? (
                            <span className="unconfigured" title="尚未配置密钥" />
                          ) : undefined
                        }
                      />
                    )}
                  </div>
                  <Segment label="浏览器模式" options={modes} value={browser} disabled={busy} onChange={setBrowser} />
                  <WorkerInput key={engine} workers={workers} onWorkers={setConcurrency} busy={busy} />
                </>
              )}
              {apiOnly && <Segment label="接口视图" options={apiViews} value={apiView} onChange={setAPIView} />}
              {tab === 'history' && (
                <Button
                  variant="outline"
                  disabled={!desktop}
                  onClick={() =>
                    void Workbench.historyPage({ offset: page.offset, refresh: true })
                      .then(() => Workbench.board())
                      .then(setBoard)
                      .catch(showError)
                  }
                >
                  <RefreshCw data-icon="inline-start" />
                  刷新
                </Button>
              )}
              {casePage && active && (
                <Button
                  title="停止当前结果区的批次"
                  variant="destructive"
                  className="stop-current"
                  aria-label="停止运行"
                  disabled={active.status === 'stopping'}
                  onClick={() => void Workbench.stopRun(active.id).catch(showError)}
                >
                  <Square fill="currentColor" />
                  <span>{active.status === 'stopping' ? '停止中' : '停止运行'}</span>
                </Button>
              )}
              {casePage && !flowPage && runButton}
              {tab === 'tasks' && <span className="config-hint">全局上限 {board.limit} 条 · 在运行设置中调整</span>}
              {tab === 'models' && !busy && <span className="config-hint">密钥保存在本机钥匙串</span>}
            </div>
          </header>
          {ego && tab === 'cases' && (
            <div className="ego-note">
              <Globe />
              <span>
                {egoSpaces > 1 ? (
                  <strong>ego lite · {egoSpaces} 个独立空间并行。 </strong>
                ) : Math.min(workers, board.limit) === 1 ? (
                  '当前为顺序执行，可在顶部工具栏切换为并行。 '
                ) : (
                  `勾选多条用例后，最多 ${Math.min(workers, board.limit)} 个独立空间并行。 `
                )}
                {selectedCases.some(isTodoExample) && !active?.smoke
                  ? '内置 TodoMVC 示例各用一份临时待办列表。其他同站点用例可能共享登录状态和数据。'
                  : '不同空间访问同一站点时，仍可能共享登录状态和数据。'}
              </span>
            </div>
          )}
          {error && (
            <div className="global-error">
              <Message onClose={() => setError('')}>{error}</Message>
            </div>
          )}
          {!loaded ? (
            <div className="loading">
              <Spinner />
              正在加载工作台
            </div>
          ) : (
            <>
              {flowPage && (
                <Suspense
                  fallback={
                    <div className="loading">
                      <Spinner />
                    </div>
                  }
                >
                  <APIFlows
                    library={lib}
                    refresh={refresh}
                    cases={web.cases}
                    sources={recent.flows ?? []}
                    current={current}
                    active={board.active}
                    focus={focusID}
                    setFocus={setFlowCase}
                    webDraft={web.draft}
                    webDirty={web.dirty}
                    workers={workers}
                    onWorkers={setConcurrency}
                    onOpen={(row) =>
                      chooseHit({
                        kind: 'case',
                        caseId: row.id,
                        projectId: row.projectID || '',
                        title: row.name,
                        field: '名称',
                        snippet: '',
                      })
                    }
                    onAppend={(row) => {
                      if (row.id !== web.draft?.id) web.setLogin(null)
                      web.setDraft(row)
                      if (ego) setBrowser('headless')
                      changeTab('cases')
                    }}
                    onLaunch={setLaunch}
                    onSuite={setSuiteEditor}
                    onHistory={(id) => changeTab('history', id)}
                    onTasks={(id) => changeTab('tasks', id)}
                    onNotice={setNotice}
                    onRequests={() => setAPIView('requests')}
                    onCases={() => changeTab('cases')}
                  />
                </Suspense>
              )}
              {casePage && !flowPage && (
                <Cases
                  key={tab + jump}
                  destination={destination}
                  onRunCases={runCases}
                  onRetry={retry}
                  onDraft={review}
                  onSelectResult={selectResult}
                  onAnalyze={analyze}
                  missingRuntime={absent}
                  runtimeChecked={!!runtime.info}
                  globalLimit={desktop ? board.limit : Infinity}
                  workers={workers}
                  onWorkers={setConcurrency}
                  projects={lib.projects}
                  cases={cases}
                  visibleProjects={editor.projects}
                  otherDraftProject={otherEditor.draft?.projectID || ''}
                  copyVersion={
                    otherEditor.dirty
                      ? null
                      : (row) => {
                          otherEditor.setChecked([])
                          otherEditor.setDraft({ ...row, id: '', hasLogin: false })
                          if (row.mode === 'api') setAPIView('requests')
                          changeTab(caseSection(row))
                        }
                  }
                  shared={lib.sharedSteps ?? []}
                  suites={(lib.suites ?? []).filter((s) => !s.flow && (s.browser === 'api') === apiOnly)}
                  environments={lib.environments ?? []}
                  apiOnly={apiOnly}
                  apiEnvironment={apiEnvironment}
                  onAPIEnvironment={setAPIEnvironment}
                  onNotice={setNotice}
                  draft={draft}
                  edit={setDraft}
                  login={login}
                  onLogin={setLogin}
                  dirty={dirty}
                  onSave={save}
                  onRefresh={refresh}
                  checked={checked}
                  onCheck={setChecked}
                  current={current}
                  history={sectionRuns}
                  latest={recent.cases}
                  onSuite={() =>
                    setSuiteEditor({
                      id: '',
                      name: '',
                      caseIDs: projectTree(lib.projects, cases).ids.filter((id) => selection.has(id)),
                      browser: apiOnly ? 'api' : browser,
                      workers,
                      environmentID: apiOnly ? (apiEnvironment === 'original' ? '' : apiEnvironment) : (webEnvironment === 'original' ? '' : webEnvironment),
                    })
                  }
                  onError={showError}
                  onHistory={showRunHistory}
                  onSmoke={smoke}
                  headless={browser === 'headless'}
                  ego={ego}
                  busy={busy}
                />
              )}
              {tab === 'history' && (
                <Suspense fallback={<Spinner />}><HistoryView
                  key={jump}
                  destination={destination}
                  history={history}
                  page={page}
                  paginate={changePage}
                  selectedID={selectedRun}
                  onSelect={selectRun}
                  revision={board.revision}
                  onError={showError}
                  onAnalyze={taskProps.onAnalyze}
                  onTasks={taskProps.onTasks}
                /></Suspense>
              )}
              <Suspense
                fallback={
                  <div className="loading">
                    <Spinner />
                  </div>
                }
              >
                {(tab === 'suites' || tab === 'environments') && (
                  <Presets
                    key={tab}
                    {...presetProps}
                    environment={tab === 'environments'}
                    recent={recent.suites}
                    editSuite={setSuiteEditor}
                    launch={setLaunch}
                    analyze={taskProps.onAnalyze}
                    onError={showError}
                  />
                )}
                {tab === 'runtime' && <Runtime runtime={runtime} onChange={afterRuntime} />}
                {tab === 'settings' && <Settings {...presetProps} board={board} onError={showError} />}
                {tab === 'tasks' && <TaskCenter {...taskProps} />}
                {(tab === 'analysis' || tab === 'flaky' || tab === 'usage') && <TestAnalysis {...taskProps} view={tab === 'analysis' ? 'diagnose' : tab} />}
                {tab === 'agent' && (
                  <AgentAccess library={lib} board={board} onNotice={setNotice} onError={showError} refresh={refresh} />
                )}
                {tab === 'drafts' && (
                  <Drafts
                    key={jump}
                    destination={destination}
                    edited={editedDrafts}
                    setEdited={setEditedDrafts}
                    library={lib}
                    revision={board.revision}
                    onError={showError}
                    afterReview={afterReview}
                    onNotice={setNotice}
                    dirtyID={web.dirty && web.draft ? web.draft.id : ''}
                  />
                )}
              </Suspense>
              {modelsOpened && (
                <div hidden={tab !== 'models'} className="models-host">
                  <Suspense fallback={<Spinner />}>
                    <Models library={lib} env={env} refresh={refresh} select={chooseModel} onNotice={setNotice} />
                  </Suspense>
                </div>
              )}
            </>
          )}
        </div>
        <Suspense fallback={null}>
          {suiteEditor && (
            <SuiteEditor
              lockKind={tab === 'cases' || flowPage}
              {...presetProps}
              initial={suiteEditor}
              close={() => setSuiteEditor(undefined)}
            />
          )}
          {launch && (
            <LaunchPreview
              {...presetProps}
              generating={flowPage && !!launch.caseIDs?.length && !launch.retryID}
              dirtyIDs={[web, api].flatMap((e) => (e.dirty && e.draft?.id ? [e.draft.id] : []))}
              request={launch}
              close={() => setLaunch(undefined)}
              onRun={(run) => {
                track(run)
                if (!casePage) changeTab('tasks', run.id)
              }}
            />
          )}
        </Suspense>
        {searchOpen && (
          <Suspense fallback={null}>
            <GlobalSearch library={lib} board={board} onChoose={chooseHit} close={() => setSearchOpen(false)} />
          </Suspense>
        )}
        {pendingCase && (
          <Confirm
            title="放弃未保存的用例更改？"
            description={'切换到「' + pendingCase.title + '」会丢失当前用例的未保存内容。'}
            action="放弃并切换"
            onClose={() => setPendingCase(undefined)}
            onConfirm={() => chooseHit(pendingCase, true)}
          />
        )}
        {notice && (
          <div role="status" className="toast-notice">
            {notice}
            <Button aria-label="关闭通知" size="icon-xs" variant="ghost" onClick={() => setNotice('')}>
              <X />
            </Button>
          </div>
        )}
        {(help||missing) && <Suspense fallback={null}><WorkbenchHelp missing={missing} envMessage={env.message} apiOnly={apiOnly} openRuntime={openRuntime} busy={busy} close={()=>{setMissing(false);setHelp(false)}} smoke={smoke} models={()=>changeTab('models')} /></Suspense>}
      </div>
    </ManageRuntime.Provider>
  )
}
