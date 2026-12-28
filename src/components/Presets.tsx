import { dateText, deletePreset, desktop, errorText, previewMessage, previewRun, saveEnvironment, saveSuite } from '@/desktop'
import { mixedMessage } from '@/lib/api'
import { workerLimit } from '@/lib/concurrency'
import { replanningLabel } from '@/lib/replanning'
import { projectOptions, projectTree } from '@/lib/projects'
import {
  Workbench,
  type LaunchRequest,
  type Run,
  type RunPreview,
  type SiteEnvironment,
  type Suite,
  type Workspace,
} from '@/mygo'
import '@/styles/agent.css'
import '@/styles/regression.css'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  FolderCheck,
  Globe,
  Layers,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageCheckEditor } from './PageChecks'
import { RunProfiles } from './RunProfiles'
import { TimedRun } from './TimedSuite'
import { TokenUsage } from './TokenUsage'
import { Confirm, IconButton, Message, Picker, Segment } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const browsers = [
  { value: 'headed', label: '可视化' },
  { value: 'headless', label: '无头' },
  { value: 'ego', label: 'ego lite' },
]
function environments(lib: Workspace) {
  return [{ value: 'original', label: '用例原址' }, ...(lib.environments ?? []).map((e) => ({ value: e.id, label: e.name }))]
}
interface Common {
  library: Workspace
  refresh: () => Promise<Workspace>
  onNotice: (text: string) => void
}
type Editor<T> = Common & { initial: T; close: () => void }
export function SuiteEditor({
  initial,
  library: lib,
  refresh,
  onNotice,
  close,
  lockKind,
}: Editor<Suite> & { lockKind?: boolean }) {
  const [row, setRow] = useState(initial)
  const [workers, setWorkers] = useState(String(initial.workers))
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const names = new Map(projectOptions(lib.projects).map((p) => [p.value, p.label]))
  const byId = new Map(lib.cases.map((c) => [c.id, c]))
  const members = new Set(row.caseIDs)
  const selected = lib.cases.filter((c) => members.has(c.id))
  const invalid = selected.length !== members.size
  const hasWeb = lib.cases.some((c) => c.mode !== 'api')
  const hasAPI = lib.cases.some((c) => c.mode === 'api')
  const flow = !!row.flow
  const apiOnly =
    !flow && (selected.length ? selected.every((c) => c.mode === 'api') : hasAPI && (!hasWeb || row.browser === 'api'))
  const mixed = !apiOnly && selected.some((c) => c.mode === 'api')
  const browser = flow || apiOnly ? 'api' : row.browser === 'api' ? 'headed' : row.browser
  const chooseKind = !lockKind && hasWeb && (hasAPI || desktop)
  // A bulk add must never create a batch that the scheduler cannot launch.
  const candidates = lib.cases.filter((c) => (c.mode === 'api') === apiOnly && !members.has(c.id))
  const available = mixed ? [] : projectTree(lib.projects, candidates, query).ids
  const count = workerLimit(workers)
  function move(i: number, by: number) {
    const ids = [...row.caseIDs]
    ids.splice(i + by, 0, ...ids.splice(i, 1))
    setRow({ ...row, caseIDs: ids })
  }
  function caption(id: string) {
    const c = byId.get(id)
    return c ? (
      <span className="member-title">
        <strong>{c.name}</strong>
        <small>
          {names.get(c.projectID ?? '') || '未分组'} ·{' '}
          {flow ? '来源用例' : c.api?.method || (c.mode === 'script' ? '脚本' : c.mode.toUpperCase())}
        </small>
      </span>
    ) : (
      <span className="member-title console-negative">已失效 · {id}</span>
    )
  }
  async function save() {
    if (!count || pending) return
    setPending(true)
    try {
      const next = { ...row, browser, workers: count }
      if (['api', 'ego'].includes(browser)) {
        delete next.profiles
        delete next.checks
      }
      if (next.checks) {
        const c = { ...next.checks }
        if (c.visual) c.visual = { ...c.visual, masks: (c.visual.masks ?? []).map((m) => m.trim()).filter(Boolean) }
        if (!c.visual && !c.evidence && !c.accessibility && !c.mocks?.length) delete next.checks
        else next.checks = c
      }
      const saved = await saveSuite(next)
      await refresh()
      onNotice('已保存「' + saved.name + '」 · ' + saved.caseIDs.length + ' 条用例')
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close()
      }}
    >
      <DialogContent className="preset-dialog suite-editor">
        <DialogHeader>
          <DialogTitle>{row.id ? '编辑测试套件' : '新建测试套件'}</DialogTitle>
          <DialogDescription>
            跨项目保存固定清单。编辑或移动用例会同步生效，新增用例需手动加入。
            {flow
              ? '按来源用例保存，每次运行使用所有当前数据行的最新动线。动线内按顺序执行，动线之间可并行。'
              : chooseKind && '网页和接口分开运行，清空清单后可切换类型。'}
          </DialogDescription>
        </DialogHeader>
        {chooseKind && (
          <Segment
            label="套件类型"
            value={flow ? 'flow' : apiOnly ? 'api' : 'web'}
            options={[
              { value: 'web', label: '网页用例' },
              ...(desktop ? [{ value: 'flow', label: '调用动线' }] : []),
              ...(hasAPI ? [{ value: 'api', label: '接口用例' }] : []),
            ]}
            disabled={members.size > 0 || pending}
            onChange={(kind) => {
              setQuery('')
              setRow({
                ...row,
                flow: kind === 'flow',
                browser: kind !== 'web' ? 'api' : initial.browser === 'api' ? 'headed' : initial.browser,
              })
            }}
          />
        )}
        <div className="preset-fields">
          <label>
            套件名称
            <Input placeholder="每日冒烟测试" value={row.name} onChange={(e) => setRow({ ...row, name: e.target.value })} />
          </label>
          <label>
            默认环境
            <Picker
              label="默认环境"
              options={environments(lib)}
              value={row.environmentID || 'original'}
              onChange={(id) => setRow({ ...row, environmentID: id === 'original' ? '' : id })}
            />
          </label>
          {flow || apiOnly || mixed ? (
            <div className="preset-field">
              执行方式<strong>{mixed ? '需分批运行' : flow ? '接口动线' : '接口测试'}</strong>
            </div>
          ) : (
            <label>
              浏览器模式
              <Picker label="套件浏览器" options={browsers} value={browser} onChange={(browser) => setRow({ ...row, browser })} />
            </label>
          )}
          <label>
            并行数
            <Input
              type="number"
              min={1}
              step={1}
              aria-invalid={!count}
              value={workers}
              onChange={(e) => setWorkers(e.target.value)}
            />
          </label>
        </div>
        {!mixed && browser !== 'api' && browser !== 'ego' && (
          <RunProfiles suite={row} onChange={(patch) => setRow({ ...row, ...patch })} />
        )}
        {!mixed && browser !== 'api' && browser !== 'ego' && (
          <PageCheckEditor value={row.checks} onChange={(checks) => setRow({ ...row, checks })} />
        )}
        <div className="member-columns">
          <div>
            <div className="console-heading">
              <strong>可选用例 · {available.length}</strong>
              <Button
                size="xs"
                variant="ghost"
                disabled={!available.length}
                onClick={() => setRow({ ...row, caseIDs: [...row.caseIDs, ...available] })}
              >
                全部加入
              </Button>
            </div>
            <Input
              type="search"
              placeholder="搜索项目组或用例"
              aria-label="筛选可选用例"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="member-list">
              {available.map((id) => (
                <button type="button" key={id} onClick={() => setRow({ ...row, caseIDs: [...row.caseIDs, id] })}>
                  {caption(id)}
                  <Plus size={15} />
                </button>
              ))}
              {!available.length && <p className="console-hint">没有更多匹配用例</p>}
            </div>
          </div>
          <div>
            <div className="console-heading">
              <strong>执行顺序 · {members.size}</strong>
              <span className="console-hint">按清单顺序调度</span>
            </div>
            <div className="member-list">
              {row.caseIDs.map((id, i) => {
                const name = byId.get(id)?.name || id
                return (
                  <div key={id}>
                    <span className="member-number">{i + 1}</span>
                    {caption(id)}
                    <IconButton label={'上移 ' + name} icon={ArrowUp} disabled={!i} onClick={() => move(i, -1)} />
                    <IconButton
                      label={'下移 ' + name}
                      icon={ArrowDown}
                      disabled={i === members.size - 1}
                      onClick={() => move(i, 1)}
                    />
                    <IconButton
                      label={'移除 ' + name}
                      icon={X}
                      onClick={() => setRow({ ...row, caseIDs: row.caseIDs.filter((x) => x !== id) })}
                    />
                  </div>
                )
              })}
              {!members.size && <p className="console-hint">点击可选用例加入清单</p>}
            </div>
          </div>
        </div>
        {mixed && <Message>{mixedMessage}</Message>}
        {invalid && <Message>有用例已被删除，请移除失效项并核对清单。</Message>}
        {error && <Message onClose={() => setError('')}>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          <Button
            disabled={!count || !row.name.trim() || !members.size || mixed || invalid || pending}
            onClick={() => void save()}
          >
            {pending ? <Spinner /> : <Check />}保存套件
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
function EnvironmentEditor({
  initial,
  library: lib,
  refresh,
  onNotice,
  close,
  onSaved,
  webOnly,
}: Editor<SiteEnvironment> & { onSaved?: (id: string) => void; webOnly?: boolean }) {
  const [row, setRow] = useState(initial)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const origins = [
    ...new Set([
      ...lib.cases.flatMap((c) => ((!webOnly || c.mode !== 'api') && URL.canParse(c.url) ? [new URL(c.url).origin] : [])),
      ...(webOnly ? [] : (lib.flowSites?.flatMap((scope) => scope.sites) ?? [])),
    ]),
  ].filter((origin) => !row.mappings.some((m) => m.from === origin))
  function update(i: number, key: 'from' | 'to', value: string) {
    setRow({ ...row, mappings: row.mappings.map((m, j) => (j === i ? { ...m, [key]: value } : m)) })
  }
  async function save() {
    setPending(true)
    try {
      const item = await saveEnvironment(row)
      await refresh()
      onNotice('已保存「' + item.name + '」')
      onSaved?.(item.id)
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close()
      }}
    >
      <DialogContent className="preset-dialog">
        <DialogHeader>
          <DialogTitle>{initial.id ? '编辑环境' : '新建环境'}</DialogTitle>
          <DialogDescription>仅替换入口网址的协议、域名和端口。保留原路径、参数和锚点，脚本内部跳转沿用原文。</DialogDescription>
        </DialogHeader>
        <label className="preset-field">
          环境名称
          <Input value={row.name} placeholder="测试环境" onChange={(e) => setRow({ ...row, name: e.target.value })} />
        </label>
        <div className="console-heading">
          <strong>站点映射</strong>
          <div className="console-actions">
            {!!origins.length && (
              <Picker
                label="从用例选择原站点"
                value=""
                placeholder="从用例选择"
                options={origins.map((o) => ({ value: o, label: o }))}
                onChange={(value) => {
                  const slot = row.mappings.findIndex((m) => !m.from)
                  if (slot >= 0) update(slot, 'from', value)
                  else setRow({ ...row, mappings: [...row.mappings, { from: value, to: '' }] })
                }}
              />
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRow({ ...row, mappings: [...row.mappings, { from: '', to: '' }] })}
            >
              <Plus />
              添加映射
            </Button>
          </div>
        </div>
        <div className="mapping-list">
          {row.mappings.map((m, i) => (
            <div className="mapping-row" key={i}>
              <label className="preset-field">
                原站点 {i + 1}
                <Input
                  type="url"
                  spellCheck={false}
                  value={m.from}
                  placeholder="https://dev.example.com"
                  onChange={(e) => update(i, 'from', e.target.value)}
                />
              </label>
              <ArrowRight size={16} />
              <label className="preset-field">
                目标站点 {i + 1}
                <Input
                  type="url"
                  spellCheck={false}
                  value={m.to}
                  placeholder="https://test.example.com"
                  onChange={(e) => update(i, 'to', e.target.value)}
                />
              </label>
              <IconButton
                label={'移除映射 ' + (i + 1)}
                icon={X}
                disabled={row.mappings.length === 1}
                onClick={() => setRow({ ...row, mappings: row.mappings.filter((_, j) => i !== j) })}
              />
            </div>
          ))}
        </div>
        {error && <Message onClose={() => setError('')}>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          <Button
            disabled={pending || !row.name.trim() || row.mappings.some((m) => !m.from.trim() || !m.to.trim())}
            onClick={() => void save()}
          >
            {pending ? <Spinner /> : <Check />}保存环境
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
const emptyEnvironment = { id: '', name: '', mappings: [{ from: '', to: '' }] }
interface ListProps extends Common {
  environment: boolean
  recent: Run[]
  editSuite: (row: Suite) => void
  launch: (request: LaunchRequest) => void
  analyze: (id: string) => void
  onError: (error: unknown) => void
}
export function Presets(props: ListProps) {
  const { library: lib, environment, recent, editSuite, launch, analyze } = props
  const [editor, setEditor] = useState<SiteEnvironment>()
  const [removing, setRemoving] = useState<Suite | SiteEnvironment>()
  const existing = new Set(lib.cases.map((c) => c.id))
  const title = environment ? '环境' : '测试套件'
  const items = environment ? (lib.environments ?? []) : (lib.suites ?? [])
  async function remove(id: string) {
    try {
      await deletePreset(id, environment)
      await props.refresh()
      props.onNotice('已删除' + title)
    } catch (e) {
      props.onError(e)
    }
  }
  function create() {
    if (environment) setEditor(emptyEnvironment)
    else editSuite({ id: '', name: '', browser: 'headed', workers: 1, environmentID: '', caseIDs: [] })
  }
  return (
    <main className="console-page presets-page">
      <div className="console-heading preset-intro">
        <span>
          {environment
            ? '为不同项目配置原站点与目标站点的对应关系。'
            : '组合跨项目用例，按固定顺序回归。每次运行使用已保存的用例内容。'}
        </span>
        <Button onClick={create}>
          <Plus />
          新建{title}
        </Button>
      </div>
      {!items.length && (
        <Empty className="surface">
          <EmptyHeader>
            <EmptyMedia variant="icon">{environment ? <Globe /> : <Layers />}</EmptyMedia>
            <EmptyTitle>暂无{title}</EmptyTitle>
            <EmptyDescription>
              {environment
                ? '添加开发、测试或预发布站点，运行前可预览完整网址。'
                : '也可以在「端到端测试」或「接口测试」中跨项目勾选，再点击「保存为套件」。'}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {items.map((item) => {
        const suite = 'caseIDs' in item ? item : undefined
        const prev = recent.find((r) => r.suiteID === item.id)
        const invalid = suite?.caseIDs.filter((id) => !existing.has(id)).length ?? 0
        const failed = prev?.cases.filter((c) => c.status === 'failed').length ?? 0
        const passed = prev?.cases.filter((c) => c.status === 'passed').length ?? 0
        const refs = lib.suites?.filter((s) => s.environmentID === item.id).map((s) => s.name) ?? []
        return (
          <section key={item.id} className="surface console-section preset-row">
            <div className="console-heading">
              <h2>
                {suite ? <FolderCheck /> : <Globe />}
                {item.name}
                <span className="total-count">
                  {suite ? suite.caseIDs.length + ' 条' : 'mappings' in item ? item.mappings.length + ' 个站点' : ''}
                </span>
              </h2>
              <div className="console-actions">
                <IconButton
                  icon={Pencil}
                  label={'编辑 ' + item.name}
                  onClick={() => ('mappings' in item ? setEditor(item) : editSuite(item))}
                />
                <IconButton
                  icon={Copy}
                  label={'复制 ' + item.name}
                  onClick={() =>
                    'mappings' in item
                      ? setEditor({ ...item, id: '', name: item.name + ' 副本' })
                      : editSuite({ ...item, id: '', name: item.name + ' 副本' })
                  }
                />
                <IconButton icon={Trash2} label={'删除 ' + item.name} onClick={() => setRemoving(item)} />
                {suite && desktop && (suite.browser !== 'api' || lib.timed?.some((t) => t.suiteID === suite.id)) && (
                  <TimedRun
                    suite={suite}
                    config={lib.timed?.find((t) => t.suiteID === suite.id)}
                    refresh={props.refresh}
                    onNotice={props.onNotice}
                  />
                )}
                {suite &&
                  (invalid ? (
                    <Button variant="outline" size="sm" onClick={() => editSuite(suite)}>
                      处理 {invalid} 条失效用例
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => launch({ suiteID: item.id })}>
                      <Play />
                      运行套件
                    </Button>
                  ))}
              </div>
            </div>
            {suite && (
              <>
                <div className="batch-meta">
                  <span>{environments(lib).find((e) => e.value === (suite.environmentID || 'original'))?.label}</span> ·{' '}
                  <span>
                    {suite.flow
                      ? '接口动线'
                      : suite.browser === 'api'
                        ? '接口测试'
                        : browsers.find((b) => b.value === suite.browser)?.label}
                  </span>{' '}
                  · <span>{suite.workers === 1 ? '顺序执行' : '并行 ' + suite.workers + ' 条'}</span>
                  {!!suite.profiles?.length && <span> · {suite.profiles.length} 组配置</span>}
                  {!!invalid && <span className="console-negative">有 {invalid} 条用例已删除，运行前请核对清单</span>}
                </div>
                <div className="analysis-summary">
                  {prev ? (
                    <>
                      <Button variant="link" size="sm" onClick={() => analyze(prev.id)}>
                        最近运行 {dateText(prev.started)}
                      </Button>
                      <span>{prev.environmentName || '用例原址'}</span>
                      <span>
                        通过率 <b>{((100 * passed) / Math.max(1, prev.cases.length)).toFixed(1)}%</b>
                      </span>
                      <span>
                        失败 <b>{failed}</b>
                      </span>
                    </>
                  ) : (
                    <span>尚未运行</span>
                  )}
                </div>
              </>
            )}
            {'mappings' in item && (
              <>
                {item.mappings.map((m) => (
                  <div className="mapping-pair" key={m.from}>
                    <code>{m.from}</code>
                    <ArrowRight size={15} />
                    <code>{m.to}</code>
                  </div>
                ))}
                {!!refs.length && <p className="console-hint">默认使用此环境的套件 · {refs.join('、')}</p>}
              </>
            )}
          </section>
        )
      })}
      {editor && <EnvironmentEditor {...props} initial={editor} close={() => setEditor(undefined)} />}
      {removing && (
        <Confirm
          title={'删除「' + removing.name + '」？'}
          description="已有用例和运行历史都会保留。"
          onConfirm={() => void remove(removing.id)}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </main>
  )
}
interface PreviewProps extends Common {
  generating?: boolean
  request: LaunchRequest
  dirtyIDs: string[]
  close: () => void
  onRun: (run: Run) => void
}
export function LaunchPreview(props: PreviewProps) {
  const { library: lib, request, dirtyIDs, close, onRun } = props
  const suite = lib.suites?.find((s) => s.id === request.suiteID)
  const [env, setEnv] = useState(request.environmentID || suite?.environmentID || 'original')
  const [keep, setKeep] = useState<string[]>([])
  const [editor, setEditor] = useState<SiteEnvironment>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<{ plan?: RunPreview; error?: string }>()
  const trial = request.trial
  const retry = !!request.retryID
  const plan = result?.plan
  const api = plan?.browser === 'api'
  const flow = !!plan?.cases[0]?.flow
  const writes = plan?.cases.filter((c) => c.write).length ?? 0
  const unresolved = plan?.unmapped.filter((o) => !keep.includes(o)) ?? []
  const invalid = !plan || !!plan.modelIssue || plan.cases.some((c) => c.issue) || unresolved.length > 0
  const current = lib.environments?.find((e) => e.id === env)
  useEffect(() => {
    let canceled = false
    void previewRun(request.retryID ? request : { ...request, environmentID: env })
      .then((data) => {
        if (!canceled) setResult({ plan: data })
      })
      .catch((e) => {
        if (!canceled) setResult({ error: errorText(e) })
      })
    return () => {
      canceled = true
    }
  }, [env, request, version])
  function reload(value: string) {
    setResult(undefined)
    setError('')
    setKeep([])
    setEnv(value)
    setVersion((v) => v + 1)
  }
  async function start() {
    if (!plan || invalid || !desktop || pending) return
    setPending(true)
    try {
      const run = await Workbench.startRun({
        ...request,
        ...(!retry ? { environmentID: env } : {}),
        keepOrigins: keep,
        previewKey: plan.previewKey,
      })
      onRun(run)
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close()
      }}
    >
      <DialogContent className="preset-dialog launch-dialog" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>
            {trial
              ? trial.script
                ? '确认复跑 Playwright 脚本'
                : '确认提示词试跑'
              : retry
                ? '重跑失败用例'
                : props.generating
                  ? '运行来源用例并生成动线'
                  : '运行前检查'}
            {plan?.suite ? ' · ' + plan.suite : ''}
          </DialogTitle>
          <DialogDescription>
            {trial
              ? trial.script
                ? '脚本会以本机权限再次操作网站，请确认代码可信且业务操作可以重复。'
                : '将真实操作目标网站并验证结果。试跑会留下历史记录，不会写入用例库。'
              : props.generating
                ? '将按已保存的内容执行网页操作，可能修改业务数据。数据驱动用例会执行全部数据行。运行结束后自动更新动线。'
                : api
                  ? retry
                    ? flow
                      ? '仅重跑失败的调用，沿用原批次实际站点。请核对写入操作能否重复执行。'
                      : '沿用原批次实际站点，使用当前保存的接口配置。请确认操作可以重复执行。'
                    : flow
                      ? '同一动线按调用顺序执行，遇到失败会跳过后续调用。请核对实际站点、顺序和写入操作。'
                      : '按实际目标站点匹配认证配置。请核对请求方法和完整地址。'
                  : retry
                    ? '沿用原批次浏览器和已记录的实际站点，使用当前保存的用例与模型。请确认操作可重复执行。'
                    : '仅替换工作台打开的入口网址。脚本内的固定跳转地址保持原样。'}
          </DialogDescription>
        </DialogHeader>
        <div className="console-actions">
          {trial ? (
            <strong>按输入网址执行</strong>
          ) : retry ? (
            <strong>
              原环境 · {plan?.environment || (plan?.cases.some((c) => c.unknownOrigin) ? '历史站点未知' : '用例原址')}
            </strong>
          ) : (
            <>
              <Picker
                icon={Globe}
                label="运行环境"
                value={env}
                onChange={reload}
                disabled={pending}
                options={environments(lib)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  setEditor(
                    current
                      ? { ...current, mappings: [...current.mappings, ...unresolved.map((from) => ({ from, to: '' }))] }
                      : emptyEnvironment,
                  )
                }
              >
                {current ? '编辑映射' : '新建环境'}
              </Button>
            </>
          )}
          {plan && (
            <span className="console-hint">
              {plan.cases.length} {flow ? '次调用' : '条'} ·{' '}
              {flow ? '接口动线' : api ? '接口测试' : browsers.find((b) => b.value === plan.browser)?.label} ·{' '}
              {plan.workers === 1 ? '顺序执行' : '并行 ' + plan.workers + ' 条'} ·{' '}
              {plan.model || (!desktop ? '网页预览' : plan.modelIssue ? '需配置模型' : '免模型')}
            </span>
          )}
        </div>
        {plan?.replanningLimit != null && (
          <p className="console-hint">
            Midscene 每步重新规划上限 · {replanningLabel(plan.replanningLimit)}。单条限时 180
            秒，可随时停止。更多轮次可能增加费用。
          </p>
        )}
        {trial && !trial.script && (
          <div className="trial-summary" role="region" aria-label="核对步骤和通过条件" tabIndex={0}>
            <strong>执行步骤</strong>
            <p>{trial.steps}</p>
            <strong>通过条件</strong>
            <p>{trial.expected}</p>
          </div>
        )}
        {!result && <Spinner />}
        {plan && (
          <>
            {plan.cases.some((c) => dirtyIDs.includes(c.baseID || c.id)) && (
              <Message>包含尚未保存的编辑，本次将使用上次保存的内容。</Message>
            )}
            {retry && (plan.modelChanged || plan.previousModel !== plan.model) && (
              <Message>
                模型已变化 ·{' '}
                {plan.previousModel === plan.model
                  ? '接入地址、协议或模型类型已更改'
                  : (plan.previousModel || '免模型') + ' → ' + (plan.model || '免模型')}
              </Message>
            )}
            {!!plan.unmapped.length && (
              <div className="unmapped">
                <strong>
                  {retry ? '旧记录没有保存实际站点，请逐一确认使用当前用例原址' : '以下站点未映射，请补充映射或勾选保留原址'}
                </strong>
                {plan.unmapped.map((o) => (
                  <label key={o}>
                    <Checkbox
                      disabled={pending}
                      checked={keep.includes(o)}
                      onCheckedChange={(v) => setKeep(v ? [...keep, o] : keep.filter((x) => x !== o))}
                    />
                    保留原址 · {o}
                  </label>
                ))}
              </div>
            )}
            {plan.cases.some((c) => c.flow?.sourceStatus && c.flow.sourceStatus !== 'passed') && (
              <p className="api-warning" role="alert">
                部分来源用例未通过，动线只包含当时实际发起的调用。请检查执行顺序和完整性。
              </p>
            )}
            {!trial && !api && plan.cases.some((c) => c.profile || c.baseID) && (
              <p className="console-hint">
                每组数据和配置独立执行，共 {plan.cases.length} 次页面操作，其中 {plan.cases.filter((c) => c.usesAI).length}{' '}
                条使用模型。{lib.video !== 'off' ? '每条执行都会录屏，按运行设置保留。' : ''}请确认业务操作可以重复。
              </p>
            )}
            {!!plan.mockCount && (
              <Message>网络模拟已启用 · {plan.mockCount} 条规则。未匹配的请求仍会真实发送，本批次不更新调用动线。</Message>
            )}
            {plan.visual && <p className="console-hint">视觉回归已启用。未建立基线时需在运行报告中审核截图。</p>}
            {writes > 0 && (
              <p className="api-warning" role="alert">
                包含 {writes} 个写入请求，可能修改或删除数据。请核对站点后确认，只会发送一次，不自动重试。
              </p>
            )}
            <div className="target-list">
              {plan.cases.map((c, i) => (
                <div key={c.id}>
                  <strong>
                    {i + 1}. {c.name}
                  </strong>
                  <small>
                    {c.method ? (
                      <b className="api-method" data-method={c.method}>
                        {c.method}
                        {c.write ? ' · 写入' : ''}
                      </b>
                    ) : c.mode === 'script' ? (
                      '脚本'
                    ) : (
                      c.mode.toUpperCase()
                    )}
                    {c.login ? ' · 已绑定网站账号' : ''}
                  </small>
                  {c.unknownOrigin && <span className="change-warning">历史站点未知</span>}
                  {c.changed && <span className="change-warning">用例版本已变化或原版本未知</span>}
                  {c.source && URL.canParse(c.url) && c.source !== new URL(c.url).origin && <small>原站点 {c.source}</small>}
                  <code>{c.url}</code>
                  {!!c.uploads?.length && <small>上传文件 · {c.uploads.join('、')}</small>}
                  {c.issue && <span className="console-negative">{c.issue}</span>}
                </div>
              ))}
            </div>
            {plan.budget && <TokenUsage budget={plan.budget} />}
            {plan.budgetUnavailable && <Message>暂时无法读取本月用量，请核对 Token 预算。</Message>}
            {plan.modelIssue && <Message>{plan.modelIssue}</Message>}
            {plan.model && <p className="console-hint">AI 步骤会向模型发送指令和页面截图，可能产生费用。</p>}
          </>
        )}
        {!desktop && <p className="console-hint">{previewMessage}</p>}
        {(result?.error || error) && <Message>{result?.error || error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          {(error || result?.error) && (
            <Button variant="outline" disabled={pending} onClick={() => reload(env)}>
              重新检查
            </Button>
          )}
          <Button
            variant={writes ? 'destructive' : 'default'}
            disabled={invalid || pending || !desktop || !!error}
            onClick={() => void start()}
          >
            {pending ? <Spinner /> : retry ? <RotateCcw /> : <Play />}
            {retry ? '确认重跑' : writes ? '确认并运行' : '开始运行'}
          </Button>
        </DialogFooter>
        {editor && (
          <EnvironmentEditor {...props} webOnly={!api} initial={editor} onSaved={reload} close={() => setEditor(undefined)} />
        )}
      </DialogContent>
    </Dialog>
  )
}
