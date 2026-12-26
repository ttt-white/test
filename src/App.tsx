import { Cases } from '@/components/Cases'
import { HistoryView } from '@/components/Results'
import { IconButton, Message, Picker, Segment } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { batchPlan, readWorkerLimits, workerKeys } from '@/lib/concurrency'
import { projectTree } from '@/lib/projects'
import { cn } from '@/lib/utils'
import {
  ArrowUpRight,
  Boxes,
  CircleHelp,
  ClipboardList,
  Cpu,
  EyeOff,
  Globe,
  History,
  Monitor,
  MonitorCheck,
  Moon,
  Play,
  RefreshCw,
  Square,
  Sun,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { isTodoExample } from '../e2e/todo'
import { parseYaml } from '../e2e/yaml'
import { defaultEnv, desktop, errorText, library, previewMessage, running, saveCase, setWindowTitle } from './desktop'
import { Workbench, type LoginChange, type Run, type TestCase, type Workspace } from './mygo'

const tabs = [
  { label: '测试用例', icon: ClipboardList },
  { label: '运行历史', icon: History },
  { label: '模型配置', icon: Boxes },
]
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
  const [tab, setTab] = useState(0)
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
  const [current, setCurrent] = useState<Run | null>(null)
  const [starting, setStarting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [help, setHelp] = useState(false)
  const [missing, setMissing] = useState(false)
  const [notice, setNotice] = useState('')
  const active = current && running(current.status) ? current : null
  const busy = starting || !!active
  const focused = lib.cases.find((c) => c.id === draft?.id)
  const selectedCases = checked.length
    ? lib.cases.filter((row) => checked.includes(row.id)).map((row) => (draft?.id === row.id ? draft : row))
    : draft
      ? [draft]
      : []
  const scriptsOnly = selectedCases.length > 0 && selectedCases.every(localOnly)
  const plan = batchPlan(selectedCases.length, limits[engine])
  // A restored run may use a different limit. Only explicit edits change preferences.
  const workers = active ? active.workers || 1 : limits[engine]
  const egoSpaces = active ? workers : plan.workers
  const dirty = Boolean(draft && (login || !focused || JSON.stringify(draft) !== JSON.stringify(focused)))
  const showError = useCallback((e: unknown) => setError(errorText(e)), [])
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
      desktop ? Workbench.current() : null,
    ])
      .then(([data, info, entries, run]) => {
        if (canceled) return
        setLib(data)
        setEnv(info)
        setHistory(entries)
        setDraft(data.cases[0] ?? null)
        setCurrent(run ?? entries[0] ?? null)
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
  const activeId = active?.id
  useEffect(() => {
    if (!activeId) return
    let canceled = false
    let timer: number
    async function poll() {
      try {
        const next = await Workbench.current()
        if (canceled) return
        setCurrent(next)
        if (!running(next?.status)) {
          await loadHistory()
          return
        }
      } catch (e) {
        if (!canceled) showError(e)
      }
      if (!canceled) timer = window.setTimeout(() => void poll(), 400)
    }
    void poll()
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [activeId, loadHistory, showError])

  function changeTab(next: number) {
    setTab(next)
    setError('')
    if (next === 1) void loadHistory().catch(showError)
    if (next === 2) {
      setModelsOpened(true)
      void refresh().catch(showError)
    }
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
      setCurrent(result)
      setTab(0)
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
  const runButton = busy ? (
    <Button
      variant="destructive"
      className="run-button"
      disabled={starting || current?.status === 'stopping'}
      onClick={() => void Workbench.stop().catch(showError)}
    >
      {starting ? <Spinner /> : <Square fill="currentColor" data-icon="inline-start" />}
      {starting ? '启动中' : current?.status === 'stopping' ? '停止中' : '停止运行'}
    </Button>
  ) : (
    <Button className="run-button" onClick={() => void start()} disabled={!loaded || (!draft && !checked.length)}>
      <Play fill="currentColor" data-icon="inline-start" />
      {runLabel}
    </Button>
  )
  const smokeButton = (
    <Button
      variant="ghost"
      className="self-check"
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
          <div className="rail-caption">工作空间</div>
          <nav aria-label="工作空间">
            {tabs.map(({ label, icon: Icon }, i) => (
              <Button
                key={label}
                variant="ghost"
                className="nav-link"
                aria-current={tab === i ? 'page' : undefined}
                onClick={() => changeTab(i)}
              >
                <Icon data-icon="inline-start" />
                {label}
              </Button>
            ))}
          </nav>
          <div className="rail-foot">
            {smokeButton}
            <Button variant="ghost" className="help-btn" onClick={() => setHelp(true)}>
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
            <h1>{tabs[tab]?.label}</h1>
            <div className="tools">
              {tab === 0 && (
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
              {tab === 1 && (
                <Button variant="outline" onClick={() => void loadHistory().catch(showError)}>
                  <RefreshCw data-icon="inline-start" />
                  刷新
                </Button>
              )}
              {(tab === 0 || busy) && runButton}
              {tab === 2 && !busy && <span className="config-hint">密钥保存在本机钥匙串</span>}
            </div>
          </header>
          {ego && tab === 0 && (
            <div className="ego-note">
              <Globe />
              <span>
                {egoSpaces > 1 ? (
                  <strong>ego lite · {egoSpaces} 个独立空间并行。 </strong>
                ) : active ? (
                  active.cases.length > 1 ? (
                    '本批次在同一个空间内顺序执行。 '
                  ) : (
                    'ego lite · 单空间执行。 '
                  )
                ) : workers === 1 ? (
                  '当前为顺序执行，可在「全选」右侧切换为并行。 '
                ) : (
                  `勾选多条用例后，最多 ${workers} 个独立空间并行。 `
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
              {tab === 0 && (
                <Cases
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
                  history={history}
                  onError={showError}
                  onHistory={() => changeTab(1)}
                  onSmoke={() => void start(true)}
                  headless={browser === 'headless'}
                  ego={ego}
                  busy={busy}
                />
              )}
              {tab === 1 && <HistoryView history={history} current={current} />}
              {modelsOpened && (
                <div hidden={tab !== 2} className="models-host">
                  <Suspense fallback={<Spinner />}>
                    <Models library={lib} env={env} refresh={refresh} select={chooseModel} onNotice={setNotice} />
                  </Suspense>
                </div>
              )}
            </>
          )}
        </div>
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
                  changeTab(2)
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
