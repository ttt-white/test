import { Cases } from '@/components/Cases'
import { HistoryView } from '@/components/Results'
import { Confirm, IconButton, Message, Picker, Segment } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { batchPlan, readWorkerLimits, workerKeys } from '@/lib/concurrency'
import { projectTree } from '@/lib/projects'
import { cn } from '@/lib/utils'
import {
  Activity,
  ArrowUpRight,
  Boxes,
  Cable,
  ChartNoAxesCombined,
  CircleHelp,
  ClipboardList,
  Cpu,
  EyeOff,
  FilePenLine,
  Globe,
  History,
  Monitor,
  MonitorCheck,
  Moon,
  Play,
  RefreshCw,
  Search,
  Square,
  Sun,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { isTodoExample } from '../e2e/todo'
import { parseYaml } from '../e2e/yaml'
import { defaultEnv, desktop, errorText, library, previewMessage, running, saveCase, setWindowTitle } from './desktop'
import { Workbench, type LoginChange, type Run, type SearchHit, type TaskBoard, type TestCase, type Workspace } from './mygo'

const tabs = [
  { label: '测试用例', icon: ClipboardList, id: 'cases' },
  { label: '任务中心', icon: Activity, id: 'tasks' },
  { label: '运行历史', icon: History, id: 'history' },
  { label: '用例草稿', icon: FilePenLine, id: 'drafts' },
  { label: '测试分析', icon: ChartNoAxesCombined, id: 'analysis' },
  { label: '模型配置', icon: Boxes, id: 'models' },
  { label: 'Agent 接入', icon: Cable, id: 'agent' },
] as const
type Tab = (typeof tabs)[number]['id']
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
function localOnly(row: TestCase) {
  if (row.mode !== 'yaml') return row.mode === 'script'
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
  const [tab, setTab] = useState<Tab>('cases')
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
  const engine = ego ? 'ego' : 'chromium'
  const [limits, setLimits] = useState(() => readWorkerLimits(localStorage))
  function setConcurrency(n: number) {
    setLimits((prev) => ({ ...prev, [engine]: n }))
    localStorage.setItem(workerKeys[engine], String(n))
  }
  const [lib, setLib] = useState(blank)
  const [env, setEnv] = useState(defaultEnv)
  const [draft, setDraft] = useState<TestCase | null>(null)
  // Keep unsaved secrets separate from every serializable case draft.
  const [login, setLogin] = useState<LoginChange | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const [history, setHistory] = useState<Run[]>([])
  const [pinned, setPinned] = useState('')
  const current = [...board.active, ...history].find((r) => r.id === pinned) ?? board.active[0] ?? history[0] ?? null
  const [starting, setStarting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [help, setHelp] = useState(false)
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState('')
  const active = current && running(current.status) ? current : null
  const busy = starting
  const focused = lib.cases.find((c) => c.id === draft?.id)
  const selectedCases = checked.length
    ? lib.cases.filter((row) => checked.includes(row.id)).map((row) => (draft?.id === row.id ? draft : row))
    : draft
      ? [draft]
      : []
  const scriptsOnly = selectedCases.length > 0 && selectedCases.every(localOnly)
  const plan = batchPlan(selectedCases.length, Math.min(limits[engine], desktop ? board.limit : Infinity))
  // A restored run may use a different limit. Only explicit edits change preferences.
  const workers = limits[engine]
  const egoSpaces = plan.workers
  const dirty = Boolean(draft && (login || !focused || JSON.stringify(draft) !== JSON.stringify(focused)))
  const showError = useCallback((e: unknown) => setError(errorText(e)), [])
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
  const loadHistory = useCallback(async () => {
    if (desktop) setHistory(await Workbench.history())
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
      desktop ? Workbench.history() : [],
      desktop
        ? Workbench.initializeLimit(Math.max(...Object.values(readWorkerLimits(localStorage)))).then(() => Workbench.board())
        : emptyBoard,
    ])
      .then(([data, info, entries, initial]) => {
        if (canceled) return
        setLib(data)
        setEnv(info)
        setHistory(entries)
        setDraft(data.cases[0] ?? null)
        setBoard(initial)
        const run = initial.active[0]
        if (run && running(run.status)) {
          setBrowser(run.browser || (run.headless ? 'headless' : 'headed'))
          if (!run.smoke) setChecked(run.cases.map((c) => c.id))
        }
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
  }, [showError])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!loaded || !desktop) return
    let canceled = false
    let timer: number
    let revision = -1
    async function poll() {
      let delay = 1500
      try {
        const next = await Workbench.board()
        if (revision !== next.revision) {
          const entries = await Workbench.history()
          if (!canceled) setHistory(entries)
          revision = next.revision
        }
        if (!canceled) setBoard(next)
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
  }, [loaded, showError])
  function changeTab(next: Tab) {
    setDestination(undefined)
    setTab(next)
    setError('')
    if (['history', 'tasks', 'analysis'].includes(next)) void loadHistory().catch(showError)
    if (next === 'models') setModelsOpened(true)
    if (next === 'models' || next === 'agent') void refresh().catch(showError)
  }
  function chooseHit(hit: SearchHit, discard = false) {
    setSearchOpen(false)
    if (hit.kind === 'case') {
      const row = lib.cases.find((c) => c.id === hit.caseId)
      if (!row) {
        showError('用例已变更，请刷新后再试')
        return
      }
      if (draft?.id !== row.id) {
        if (dirty && !discard) {
          setPendingCase(hit)
          return
        }
        setLogin(null)
        setDraft(row)
      }
    }
    if (hit.runId) {
      setSelectedRun(hit.runId)
      changeTab(
        board.active.some((r) => r.id === hit.runId) || running(hit.status) || hit.status === 'pending' ? 'tasks' : 'history',
      )
    } else changeTab(hit.kind === 'draft' ? 'drafts' : 'cases')
    setDestination(hit)
    setJump((n) => n + 1)
  }
  async function afterReview() {
    const data = await refresh()
    if (!dirty) setDraft(data.cases.find((c) => c.id === draft?.id) ?? data.cases[0] ?? null)
    setError('')
  }
  function track(run: Run) {
    setPinned(run.id)
    setSelectedRun(run.id)
    setBoard((old) => ({ ...old, active: [run, ...old.active.filter((r) => r.id !== run.id)] }))
  }
  function openRun(id: string, view: Tab) {
    setSelectedRun(id)
    changeTab(view)
  }
  const taskProps = {
    destination,
    board,
    history,
    selected: selectedRun,
    onSelect: setSelectedRun,
    onError: showError,
    onNotice: setNotice,
    onRetry: (run: Run) => {
      track(run)
      changeTab('tasks')
    },
    onAnalyze: (id: string) => openRun(id, 'analysis'),
    onTasks: (id: string) => openRun(id, 'tasks'),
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
    if (!desktop) {
      showError(previewMessage)
      return
    }
    setStarting(true)
    try {
      let ids: string[] = []
      if (!smoke) {
        for (const c of selectedCases) if (c.mode === 'yaml') parseYaml(c.yaml)
        if (!scriptsOnly && lib.selected === 'env') {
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
          const selection = new Set(checked)
          const rows = row && inBatch ? lib.cases.map((c) => (c.id === row.id ? row : c)) : lib.cases
          ids = projectTree(lib.projects, rows).ids.filter((id) => selection.has(id))
        } else if (row) ids = [row.id]
      }
      const result = await Workbench.start(ids, browser, smoke, smoke ? 1 : plan.workers)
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
  const runLabel = checked.length ? plan.label : draft?.mode === 'yaml' ? '运行 YAML' : scriptsOnly ? '运行脚本' : '运行用例'
  const runButton = (
    <Button className="run-button" onClick={() => void start()} disabled={starting || !loaded || (!draft && !checked.length)}>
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
      title="使用当前浏览器自检，无需 API 密钥"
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
              {tab === 'history' && (
                <Button variant="outline" onClick={() => void loadHistory().catch(showError)}>
                  <RefreshCw data-icon="inline-start" />
                  刷新
                </Button>
              )}
              {tab === 'cases' && active && (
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
              {tab === 'cases' && runButton}
              {tab === 'tasks' && <span className="config-hint">全局上限 {board.limit} 条 · 在 Agent 接入中调整</span>}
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
              {tab === 'cases' && (
                <Cases
                  key={jump}
                  destination={destination}
                  globalLimit={desktop ? board.limit : Infinity}
                  workers={workers}
                  onWorkers={setConcurrency}
                  projects={lib.projects}
                  cases={lib.cases}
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
                  history={[...board.active, ...history]}
                  onError={showError}
                  onHistory={() => changeTab('history')}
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
                  current={null}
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
                    dirtyID={dirty && draft ? draft.id : ''}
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
                Playwright 脚本无需 API 密钥。
              </p>
              <p>
                切到 YAML 可把中文操作转成任务，或导入本机 .yaml / .yml 文件。AI
                操作与断言使用当前模型。测试报告中可以查看原版回放和连续录屏。
              </p>
              <p>⌘ K 打开全局搜索，⌘ F 筛选用例列表。空格分隔多个搜索词，选择历史结果可定位对应步骤。</p>
              <p>
                任务中心可分别停止批次，关闭窗口后测试继续。Agent 接入可配置共享并行数与项目权限。Agent
                提交的草稿需要审核后才入库。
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
