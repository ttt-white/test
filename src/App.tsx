import { Cases } from '@/components/Cases'
import { HistoryView } from '@/components/Results'
import { Confirm, IconButton, Message, Picker, Segment } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { batchPlan, readWorkerLimits, workerKeys, workerLimit } from '@/lib/concurrency'
import { rowCount } from '@/lib/data'
import { useHistoryPage, useRecent, useRunDetail } from '@/lib/history'
import { caseSection, projectTree, sectionLibrary, type CaseSection } from '@/lib/projects'
import { cn } from '@/lib/utils'
import {
  Activity,
  ArrowUpRight,
  Boxes,
  Braces,
  Cable,
  ChartNoAxesCombined,
  CircleHelp,
  ClipboardList,
  Cpu,
  EyeOff,
  FilePenLine,
  Globe,
  History,
  Layers,
  Monitor,
  MonitorCheck,
  Moon,
  Network,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Sun,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { isTodoExample } from '../e2e/todo'
import { parseYaml } from '../e2e/yaml'
import { defaultEnv, desktop, errorText, library, previewMessage, running, saveCase, setWindowTitle } from './desktop'
import {
  Workbench,
  type LaunchRequest,
  type LoginChange,
  type Run,
  type SearchHit,
  type Suite,
  type TaskBoard,
  type TestCase,
  type Workspace,
} from './mygo'

const tabs = [
  { label: '端到端测试', icon: ClipboardList, id: 'cases' },
  { label: '接口测试', icon: Braces, id: 'api' },
  { label: '测试套件', icon: Layers, id: 'suites' },
  { label: '环境管理', icon: Network, id: 'environments' },
  { label: '任务中心', icon: Activity, id: 'tasks' },
  { label: '运行历史', icon: History, id: 'history' },
  { label: '用例草稿', icon: FilePenLine, id: 'drafts' },
  { label: '测试分析', icon: ChartNoAxesCombined, id: 'analysis' },
  { label: '运行设置', icon: Settings2, id: 'settings' },
  { label: '模型配置', icon: Boxes, id: 'models' },
  { label: 'Agent 接入', icon: Cable, id: 'agent' },
] as const
type Tab = (typeof tabs)[number]['id']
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
const emptyBoard: TaskBoard = { active: [], used: 0, limit: 4, connections: 0, revision: 0, pending: 0 }
const modes = [
  { value: 'headed', label: '可视化', icon: Monitor },
  { value: 'headless', label: '无头', icon: EyeOff },
  { value: 'ego', label: 'ego lite', icon: Globe },
]
const blank: Workspace = { projects: [], cases: [], providers: [], selected: 'env' }
const Models = lazy(() => import('@/components/Models').then((m) => ({ default: m.Models })))

function useCaseEditor(lib: Workspace, section: CaseSection) {
  const { cases, projects } = useMemo(() => sectionLibrary(lib.projects, lib.cases, section), [lib.projects, lib.cases, section])
  const [editing, setDraft] = useState<TestCase | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const [pinned, setPinned] = useState('')
  // Never serialize credentials into case drafts or navigation state.
  const [login, setLogin] = useState<LoginChange | null>(null)
  const draft = editing ?? cases[0] ?? null
  const focused = cases.find((c) => c.id === draft?.id)
  const dirty = useMemo(
    () => Boolean(draft && (login || !focused || (draft !== focused && JSON.stringify(draft) !== JSON.stringify(focused)))),
    [draft, focused, login],
  )
  const restore = useCallback(
    (data: Workspace, run?: Run) => {
      const rows = data.cases.filter((c) => caseSection(c) === section)
      const ids = new Set(rows.map((c) => c.id))
      const selected = run && !run.smoke ? [...new Set(run.cases.map((c) => c.baseID || c.id))].filter((id) => ids.has(id)) : []
      setDraft(rows.find((c) => c.id === selected[0]) ?? rows[0] ?? null)
      setChecked(selected)
      setPinned(run?.id ?? '')
    },
    [section],
  )
  return { cases, projects, draft, setDraft, login, setLogin, checked, setChecked, dirty, pinned, setPinned, restore }
}

function localOnly(row: TestCase) {
  if (row.mode !== 'yaml') return row.mode === 'script' || row.mode === 'api'
  try {
    return !parseYaml(row.yaml).model
  } catch {
    return false
  }
}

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
  const [board, setBoard] = useState(emptyBoard)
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
  const recent = useRecent(board.revision, showError)
  const { page, paginate, locate } = useHistoryPage(board.revision, showError, tab === 'analysis')
  const history = page.rows
  const fits = (r: Run) => (r.browser === 'api') === apiOnly && !!r.cases[0]?.flow === flowPage
  const sectionRuns = board.active.filter(fits)
  const pinnedID = flowPage ? flowPinned : pinned
  const activeRun = sectionRuns.find((r) => r.id === pinnedID) ?? sectionRuns[0]
  const focusID = flowCase || web.draft?.id || ''
  const flowResult = flowPage
    ? (recent.flows?.find((s) => s.ref.rowID === focusID) ?? recent.flows?.find((s) => s.ref.caseID === focusID))?.resultID
    : undefined
  const recentID = flowPage ? flowResult || recent.latestFlowID : apiOnly ? recent.latestAPIID : recent.latestWebID
  // Older desktop services only return the single, workspace-wide latest ID.
  const legacyID = !recent.latestWebID && !recent.latestAPIID && !recent.latestFlowID ? recent.latestID : ''
  const latest = useRunDetail(
    casePage && !activeRun ? flowResult || pinnedID || recentID || legacyID : '',
    board.revision,
    showError,
  )
  const current = activeRun ?? (latest && fits(latest) ? latest : null)
  const [starting, setStarting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [help, setHelp] = useState(false)
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState('')
  const active = current && running(current.status) ? current : null
  const busy = starting
  const selection = useMemo(() => new Set(checked), [checked])
  const selectedCases = checked.length
    ? cases.filter((row) => selection.has(row.id)).map((row) => (draft?.id === row.id ? draft : row))
    : draft
      ? [draft]
      : []
  const engine = apiOnly ? 'api' : ego ? 'ego' : 'chromium'
  function setConcurrency(n: number) {
    setLimits((prev) => ({ ...prev, [engine]: n }))
    localStorage.setItem(engine === 'api' ? 'midscene.api.workers' : workerKeys[engine], String(n))
  }
  const scriptsOnly = selectedCases.length > 0 && selectedCases.every(localOnly)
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
  const refresh = useCallback(async () => {
    const [data, info] = await Promise.all([library(), desktop ? Workbench.environment() : defaultEnv])
    setLib(data)
    setEnv(info)
    return data
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('midscene.theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    setWindowTitle()
    let canceled = false
    void Promise.all([
      library(),
      desktop ? Workbench.environment() : defaultEnv,
      desktop
        ? Workbench.initializeLimit(Math.max(...Object.values(readWorkerLimits(localStorage)))).then(() => Workbench.board())
        : emptyBoard,
    ])
      .then(([data, info, initial]) => {
        if (canceled) return
        setLib(data)
        setEnv(info)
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
  }, [showError, restoreWeb, restoreAPI])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!loaded || !desktop) return
    let canceled = false
    let timer: number
    let lastMinute = -1,
      lastNotice = Date.now()
    async function poll() {
      let delay = 1500
      try {
        const next = await Workbench.board()
        if (canceled) return
        setBoard(next)
        const fresh = next.notices?.filter((n) => n.at > lastNotice) ?? []
        if (fresh.length) {
          lastNotice = fresh.at(-1)!.at
          setNotice(fresh.map((n) => n.text).join(' · '))
          void refresh().catch(showError)
        }
        const minute = Math.floor(Date.now() / 60000)
        if (next.hasTimed && minute !== lastMinute) {
          lastMinute = minute
          void Workbench.checkTimedSuites().catch((e) => {
            if (!canceled) showError(e)
          })
        }
        if (next.active.length) delay = 450
      } catch (e) {
        if (!canceled) showError(e)
      }
      if (!canceled) timer = window.setTimeout(() => void poll(), delay)
    }
    void poll()
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [loaded, showError, refresh])
  function changeTab(next: Tab, anchor = '') {
    if (next === 'api' && tab === 'cases' && web.draft?.id) setFlowCase(web.draft.id)
    setDestination(undefined)
    setTab(next)
    setError('')
    if (['history', 'tasks', 'analysis'].includes(next)) {
      locate(anchor)
      setSelectedRun(anchor)
    }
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
    if (item.mode === 'yaml') item.url = parseYaml(item.yaml).url || item.url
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
  async function start(smoke = false) {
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
        for (const c of selectedCases) if (c.mode === 'yaml') parseYaml(c.yaml)
        if (desktop && !scriptsOnly && lib.selected === 'env') {
          const info = await Workbench.environment()
          setEnv(info)
          if (!info.ready) {
            setMissing(true)
            return
          }
        }
        const inBatch = draft && checked.includes(draft.id)
        const row = dirty && draft && (!checked.length || inBatch) ? await save(draft, login) : draft
        if (checked.length) {
          const rows = row && inBatch ? cases.map((c) => (c.id === row.id ? row : c)) : cases
          ids = projectTree(lib.projects, rows).ids.filter((id) => selection.has(id))
        } else if (row) ids = [row.id]
      }
      if (!smoke) {
        setLaunch({
          caseIDs: ids,
          browser: apiOnly ? 'api' : browser,
          workers: plan.workers,
          ...(apiOnly ? { environmentID: apiEnvironment } : {}),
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
  const smokeButton = (
    <Button
      variant="ghost"
      className="self-check"
      aria-label="浏览器自检"
      onClick={() => void start(true)}
      disabled={busy}
      title="使用当前浏览器自检，无需模型密钥"
    >
      <MonitorCheck data-icon="inline-start" />
      浏览器自检
      <ArrowUpRight data-icon="inline-end" />
    </Button>
  )
  return (
    <TooltipProvider delay={300}>
      <div className="app-shell">
        <aside className="rail">
          <div className="wordmark">
            <img src="/mark.svg" width="34" height="34" alt="" />
            Midscene
          </div>
          <Button
            variant="outline"
            className="search-launch"
            aria-keyshortcuts="Meta+K Control+K"
            aria-label="全局搜索"
            title="全局搜索 (⌘ K)"
            disabled={!loaded}
            onClick={() => setSearchOpen(true)}
          >
            <Search data-icon="inline-start" />
            <span>全局搜索</span>
            <kbd>⌘ K</kbd>
          </Button>
          <div className="rail-caption">工作空间</div>
          <nav aria-label="工作空间">
            {tabs.map(({ label, icon: Icon, id }) => (
              <Button
                key={label}
                variant="ghost"
                className="nav-link"
                aria-label={label}
                title={label}
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => changeTab(id)}
              >
                <Icon data-icon="inline-start" />
                <span>{label}</span>
                {id === 'tasks' && board.active.length > 0 && <b className="nav-count">{board.active.length}</b>}
                {id === 'drafts' && board.pending > 0 && <b className="nav-count">{board.pending}</b>}
              </Button>
            ))}
          </nav>
          <div className="rail-foot">
            {smokeButton}
            <Button variant="ghost" className="help-btn" aria-label="使用帮助" onClick={() => setHelp(true)}>
              <CircleHelp data-icon="inline-start" />
              使用帮助
            </Button>
            <div className="rail-bottom">
              <span className={cn('connection', desktop && 'connected')}>{desktop ? '桌面端已连接' : '浏览器预览'}</span>
              <IconButton label={dark ? '切换到浅色' : '切换到深色'} icon={dark ? Sun : Moon} onClick={() => setDark(!dark)} />
            </div>
          </div>
        </aside>
        <div className="work-area">
          <header className="toolbar">
            <h1>{tabs.find((item) => item.id === tab)?.label}</h1>
            <div className="tools">
              {tab === 'cases' && (
                <>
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
                  '当前为顺序执行，可在「全选」右侧切换为并行。 '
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
                      environmentID: apiOnly && apiEnvironment !== 'original' ? apiEnvironment : '',
                    })
                  }
                  onError={showError}
                  onHistory={() => changeTab('history', current?.id)}
                  onSmoke={() => void start(true)}
                  headless={browser === 'headless'}
                  ego={ego}
                  busy={busy}
                />
              )}
              {tab === 'history' && (
                <HistoryView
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
                />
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
                {tab === 'settings' && <Settings {...presetProps} board={board} onError={showError} />}
                {tab === 'tasks' && <TaskCenter {...taskProps} />}
                {tab === 'analysis' && <TestAnalysis {...taskProps} />}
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
        <Dialog
          open={help || missing}
          onOpenChange={(open) => {
            if (!open) {
              setHelp(false)
              setMissing(false)
            }
          }}
        >
          <DialogContent className="guide-dialog">
            <DialogHeader>
              <DialogTitle>{missing ? '先连接一个模型' : '使用工作台'}</DialogTitle>
              <DialogDescription>
                {missing ? env.message : '选择或新建用例，每行填写一个操作，最后用一句话描述预期结果。'}
              </DialogDescription>
            </DialogHeader>
            <div className="guide-text">
              <p>
                在「模型配置」添加供应商，或将 <code>.env.example</code> 复制为 <code>.env.local</code>{' '}
                并填入密钥。运行时，页面截图与指令会发送给选定的模型，可能产生费用。
              </p>
              <p>
                点击项目组名称展开或收起。组名右侧的加号可新建子组，更多菜单可增加父级、改名和移动。勾选项目组可选择全部下级用例。
              </p>
              <p>
                需要登录时，将网址指向登录页，在「网站账号」填写测试账号和密码。保存用例后，两者存入本机钥匙串。
                工作台会先提交一次同站点登录表单。请从登录后的页面编写步骤，不要把密码写进脚本或指令。
              </p>
              <p>
                未勾选时运行当前用例。勾选多条后，ego lite 默认最多并行 4 条，Chromium
                默认顺序执行。在「全选」右侧输入正整数设置并行数，填 1 顺序执行，两种浏览器分别记住设置。并行 AI
                测试可能同时消耗多份模型额度。
              </p>
              <p>
                默认打开独立浏览器窗口，无头模式使用 1920 × 1080。ego lite
                为每条并行用例创建独立空间，空出的空间会继续执行下一条。日志里的空间编号与 ego lite 中的名称对应。
                同一站点仍可能共享登录状态和数据，请避免同时修改同一条记录。
              </p>
              <p>
                AI 操作执行后可载入生成的 Playwright 脚本。脚本只在你切换模式并点击运行后执行，请先检查内容。浏览器自检与纯
                Playwright 脚本无需模型密钥。
              </p>
              <p>
                切到 YAML 可把中文操作转成任务，或导入本机 .yaml / .yml 文件。AI
                操作与断言使用当前模型。测试报告中可以查看原版回放和连续录屏。
              </p>
              <p>
                勾选用例后可保存为测试套件。通过「环境管理」添加站点映射，在运行前核对实际网址。通过「测试分析」定位新增失败并按原环境重跑。
              </p>
              {apiOnly && (
                <p>
                  「调用动线」按端到端用例生成，补齐参数并核对请求后可按顺序运行。「独立接口」可新建请求或导入 OpenAPI、Swagger
                  JSON。单次调试不写入历史，自动化运行会生成脱敏报告。
                </p>
              )}
              <p>⌘ K 打开全局搜索，⌘ F 筛选用例列表。空格分隔多个搜索词，选择历史结果可定位对应步骤。</p>
              <p>
                任务中心可分别停止批次，关闭窗口后测试继续。在运行设置中配置全局并行数与录屏策略，在 Agent
                接入中配置项目权限。Agent 提交的草稿需要审核后才入库。
              </p>
              {!desktop && <p>{previewMessage}</p>}
            </div>
            <div className="guide-actions">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setMissing(false)
                  setHelp(false)
                  void start(true)
                }}
              >
                浏览器自检
              </Button>
              <Button
                onClick={() => {
                  setMissing(false)
                  setHelp(false)
                  changeTab('models')
                }}
              >
                配置模型
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}
