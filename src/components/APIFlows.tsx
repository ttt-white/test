import { dateText, desktop, errorText, host, previewMessage } from '@/desktop'
import { apiPending, apiSaveIssue, apiWrite } from '@/lib/api'
import { shortcutKey } from '@/lib/platform'
import { projectOptions } from '@/lib/projects'
import {
  Workbench,
  type APIFlow,
  type APIFlowSource,
  type APIFlowStep,
  type LaunchRequest,
  type Run,
  type Suite,
  type TestCase,
  type Workspace,
} from '@/mygo'
import '@/styles/agent.css'
import '@/styles/api-flow.css'
import '@/styles/api.css'
import '@/styles/regression.css'
import {
  ArrowUpRight,
  ChevronRight,
  Globe,
  History,
  Layers,
  ListOrdered,
  Network,
  Play,
  RefreshCw,
  Route,
  Save,
  Search,
  Settings2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import APIEditor from './APIEditor'
import { WorkerInput } from './Cases'
import { ResponseCheckEditor } from './ResponseCheck'
import { Results } from './Results'
import { Confirm, Message, Picker, Status } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'

interface Props {
  library: Workspace
  refresh: () => Promise<Workspace>
  cases: TestCase[]
  sources: APIFlowSource[]
  current: Run | null
  active: Run[]
  focus: string
  setFocus: (id: string) => void
  webDraft: TestCase | null
  webDirty: boolean
  workers: number
  onWorkers: (n: number) => void
  onOpen: (row: TestCase) => void
  onAppend: (row: TestCase) => void
  onLaunch: (request: LaunchRequest) => void
  onNotice: (message: string) => void
  onHistory: (id: string) => void
  onSuite: (suite: Suite) => void
  onTasks: (id: string) => void
  onRequests: () => void
  onCases: () => void
}
interface Entry {
  key: string
  row: TestCase
  source?: APIFlowSource
  label: string
  group: string
}
function available(source?: APIFlowSource) {
  return !!source?.count && !source.changed && !source.truncated && !source.unavailable
}
function detail(entry: Entry) {
  const { source } = entry
  if (!source) return '待生成'
  if (source.changed) return '待更新'
  if (source.unavailable) return '采集不可用'
  if (source.truncated) return '记录不完整'
  return source.count ? source.count + ' 次调用' : '无调用'
}
function stepCase(entry: Entry, step: APIFlowStep): TestCase {
  return {
    id: '',
    name: entry.label,
    projectID: entry.row.projectID || '',
    url: (step.call.origin || entry.source!.origin) + step.call.path,
    mode: 'api',
    api: step.request,
    script: '',
    egoScript: '',
    yaml: '',
    steps: '',
    expected: '',
  }
}
function issue(entry: Entry, step: APIFlowStep) {
  const c = stepCase(entry, step)
  return apiSaveIssue(c) || apiPending(c)
}
function sourceRows(cases: TestCase[], sources: APIFlowSource[], library: Workspace): Entry[] {
  const groups = new Map(projectOptions(library.projects).map((p) => [p.value, p.label]))
  const byCase = new Map<string, APIFlowSource[]>()
  for (const source of sources) {
    const id = source.ref.caseID
    if (!byCase.has(id)) byCase.set(id, [])
    byCase.get(id)!.push(source)
  }
  return cases.flatMap<Entry>((row) => {
    const group = groups.get(row.projectID || '') || '未分组'
    const variants = byCase.get(row.id)
    if (!variants?.length) return [{ key: row.id, row, label: row.name, group }]
    return variants.map((source) => ({
      key: source.ref.rowID,
      row,
      ...(source.ref.runID ? { source } : {}),
      label: source.ref.rowID === row.id ? row.name : source.name,
      group,
    }))
  })
}

export default function APIFlows(props: Props) {
  const {
    cases,
    library,
    sources,
    focus,
    setFocus,
    workers,
    onWorkers,
    active,
    current,
    onLaunch,
    onHistory,
    webDraft,
    webDirty,
  } = props
  const [query, setQuery] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  const [environment, setEnvironment] = useState('original')
  const [joint, setJoint] = useState(false)
  const [scope, setScope] = useState(false)
  // Keep the user's edit mounted if a background E2E rerun finishes.
  const [held, setHeld] = useState<Entry>()
  const search = useRef<HTMLInputElement>(null)
  const entries = useMemo(() => sourceRows(cases, sources, library), [cases, sources, library])
  const filtered = entries.filter(({ label, group, row }) =>
    [label, group, row.url].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const latest = entries.find((e) => e.key === focus) ?? entries.find((e) => e.row.id === focus) ?? entries[0]
  const entry = held ?? latest
  const stale = !!held && (held.source?.ref.runID !== latest?.source?.ref.runID || !!latest?.source?.changed)
  const selected = entries.filter((e) => checked.includes(e.key) && available(e.source))
  const selectable = filtered.filter((e) => available(e.source))
  const count = selectable.filter((e) => checked.includes(e.key)).length
  const row = entry?.row,
    source = entry?.source
  const sites = library.flowSites?.find((item) => item.caseID === row?.id)?.sites ?? []
  const runningSource = active.find((r) => r.browser !== 'api' && r.cases.some((c) => (c.baseID || c.id) === row?.id))
  const script = webDraft?.id === row?.id ? webDraft : row
  const canAppend = !webDirty || webDraft?.id === row?.id
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'f' &&
        !e.defaultPrevented &&
        !document.querySelector('[role=dialog],[role=alertdialog]')
      ) {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [])
  function toggle(rows: Entry[], value: boolean) {
    const keys = rows.map((e) => e.key)
    setChecked((old) => (value ? [...new Set([...old, ...keys])] : old.filter((id) => !keys.includes(id))))
  }
  function run(entries: Entry[]) {
    const flows = entries.flatMap((e) => (e.source && available(e.source) ? [e.source.ref] : []))
    if (flows[0]) {
      if (!flows.some((f) => f.rowID === entry?.key)) setFocus(flows[0].rowID)
      onLaunch({ flows, browser: 'api', environmentID: environment, workers: Math.min(workers, flows.length) })
    }
  }
  const generate =
    row &&
    (runningSource ? (
      <Button size="sm" variant="outline" onClick={() => props.onTasks(runningSource.id)}>
        <Spinner aria-hidden="true" />
        查看运行进度
      </Button>
    ) : (
      <Button
        size="sm"
        variant="outline"
        disabled={!desktop}
        title={desktop ? '预览并运行已保存的端到端用例' : previewMessage}
        onClick={() =>
          onLaunch({
            caseIDs: [row.id],
            browser:
              row.mode === 'script' && !row.script.trim()
                ? 'ego'
                : source?.browser === 'ego' && (row.mode !== 'script' || row.egoScript.trim())
                  ? 'ego'
                  : 'headless',
            workers: 1,
            environmentID: library.environments?.find((e) => e.id === source?.environmentID)?.id || 'original',
          })
        }
      >
        {source ? <RefreshCw /> : <Play />}
        {source ? '重新生成' : '运行来源用例'}
      </Button>
    ))
  return (
    <main className="workspace-layout api-flow-layout">
      <section className="surface list-panel" aria-label="用例动线列表">
        <div className="list-top">
          <h2>
            用例动线 <span className="total-count">{entries.length}</span>
          </h2>
          <Button variant="ghost" size="xs" onClick={props.onRequests}>
            新建或导入 <ArrowUpRight />
          </Button>
        </div>
        <div className="search-box">
          <Search />
          <Input
            ref={search}
            type="search"
            aria-label="搜索动线"
            placeholder="搜索用例、项目或网址"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!query && <kbd>{shortcutKey} F</kbd>}
        </div>
        <div className="all-row">
          <Checkbox
            id="flow-all"
            disabled={!selectable.length}
            checked={count > 0 && count === selectable.length}
            indeterminate={count > 0 && count < selectable.length}
            onCheckedChange={(v) => toggle(selectable, v)}
          />
          <label htmlFor="flow-all">全选动线</label>
          {!!selected.length && (
            <button className="clear-selection" onClick={() => setChecked([])}>
              清空
            </button>
          )}
          <WorkerInput workers={workers} onWorkers={onWorkers} busy={false} />
        </div>
        {!!selected.length && (
          <div className="selection-summary">
            <Button size="xs" onClick={() => run(selected)}>
              <Play />
              运行已选 {selected.length} 条动线
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() =>
                props.onSuite({
                  id: '',
                  name: '',
                  browser: 'api',
                  flow: true,
                  caseIDs: [...new Set(selected.map((e) => e.row.id))],
                  workers,
                  environmentID: environment === 'original' ? '' : environment,
                })
              }
            >
              <Layers />
              保存为套件
            </Button>
            {selected.length > count && <span>隐藏 {selected.length - count}</span>}
          </div>
        )}
        <div className="case-rows flow-sources">
          {filtered.map((e) => (
            <div key={e.key} className="flow-source" data-current={e.key === entry?.key}>
              <Checkbox
                aria-label={'勾选动线 ' + e.label}
                disabled={!available(e.source)}
                checked={checked.includes(e.key) && available(e.source)}
                onCheckedChange={(v) => toggle([e], v)}
              />
              <button
                aria-label={'查看动线 ' + e.label}
                aria-current={e.key === entry?.key ? 'true' : undefined}
                onClick={() => setFocus(e.key)}
              >
                <strong title={e.label}>{e.label}</strong>
                <span>
                  <small title={e.group}>{e.group}</small>
                  <small>{detail(e)}</small>
                </span>
              </button>
            </div>
          ))}
          {!filtered.length && <p className="console-hint p-3">{query ? '没有匹配的动线' : '暂无端到端用例'}</p>}
        </div>
        <div className="list-foot">
          <span>动线内顺序执行，多条动线可并行</span>
        </div>
      </section>
      <div className="detail-column">
        <section className="surface editor-panel flow-detail">
          {entry && row ? (
            <>
              <div className="panel-heading">
                <h2>
                  <Route />
                  <span className="truncate" title={entry.label}>
                    {entry.label}
                  </span>
                </h2>
                <div className="action-group">
                  {desktop && (
                    <Button variant="ghost" size="xs" disabled={!!runningSource} onClick={() => setScope(true)}>
                      <Settings2 />
                      站点范围{sites.length ? ' +' + sites.length : ''}
                    </Button>
                  )}
                  {script?.mode === 'script' && (
                    <Button
                      size="xs"
                      variant="ghost"
                      title={canAppend ? '添加界面与响应校验' : '请先保存正在编辑的端到端用例'}
                      disabled={!canAppend}
                      onClick={() => setJoint(true)}
                    >
                      <Network />
                      联合验证
                    </Button>
                  )}
                  <Button size="xs" variant="ghost" onClick={() => props.onOpen(row)}>
                    来源用例 <ArrowUpRight />
                  </Button>
                </div>
              </div>
              <div className="flow-content">
                <div className="flow-origin">
                  <Globe />
                  <span className="truncate" title={source?.origin || row.url}>
                    {source?.origin || host(row.url)}
                  </span>
                  {source && (
                    <>
                      <span>{source.environment || '用例原址'}</span>
                      <span className="flow-source-status">
                        来源 <Status status={source.status} />
                      </span>
                      <Button size="xs" variant="ghost" onClick={() => onHistory(source.ref.runID)}>
                        <History />
                        {dateText(source.started)}
                      </Button>
                    </>
                  )}
                </div>
                {source?.changed && <p className="api-warning">来源用例已修改。请重新运行端到端用例，更新这条动线。</p>}
                {source?.truncated && <p className="api-warning">本次调用记录超出上限，无法运行不完整的动线。请拆分来源用例。</p>}
                {source?.count ? (
                  <>
                    <div className="flow-controls">
                      <Picker
                        label="动线运行环境"
                        options={[
                          { value: 'original', label: '记录站点' },
                          ...(library.environments ?? []).map((e) => ({ value: e.id, label: e.name })),
                        ]}
                        value={environment}
                        onChange={setEnvironment}
                      />
                      {generate}
                    </div>
                    <Sequence
                      key={JSON.stringify(source.ref)}
                      entry={entry}
                      source={source}
                      hold={setHeld}
                      stale={stale}
                      library={library}
                      environment={environment}
                      onEnvironment={setEnvironment}
                      run={() => run([entry])}
                      onNotice={props.onNotice}
                    />
                  </>
                ) : (
                  <Empty className="flow-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">{runningSource ? <Spinner /> : <ListOrdered />}</EmptyMedia>
                      <EmptyTitle>
                        {runningSource
                          ? '正在生成调用动线'
                          : source?.unavailable
                            ? '本次未能采集调用'
                            : source
                              ? '本次没有可用的调用'
                              : '等待生成调用动线'}
                      </EmptyTitle>
                      <EmptyDescription>
                        {!desktop
                          ? '桌面端运行来源用例后，可在这里查看真实调用并执行接口自动化。'
                          : runningSource
                            ? '端到端测试结束后，调用顺序和状态会自动更新。'
                            : source?.unavailable
                              ? '来源用例已结束，但没有取得完整记录。请检查执行结果后重新生成。'
                              : source
                                ? '未记录到可用的 Fetch 或 XHR 请求。前后端分离时，请在「站点范围」添加后端站点并重新生成。'
                                : '运行端到端用例后，这里将按顺序显示 Fetch 和 XHR 请求。默认仅记录入口站点，其他后端请在「站点范围」中添加。'}
                      </EmptyDescription>
                    </EmptyHeader>
                    {generate}
                  </Empty>
                )}
              </div>
            </>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Route />
                </EmptyMedia>
                <EmptyTitle>先创建端到端用例</EmptyTitle>
                <EmptyDescription>每条端到端用例都会在这里拥有对应的接口调用动线。</EmptyDescription>
              </EmptyHeader>
              <Button onClick={props.onCases}>前往端到端测试</Button>
            </Empty>
          )}
        </section>
        {current &&
          (current.cases.some((c) => c.flow?.ref.rowID === entry?.key && c.flow?.ref.runID === source?.ref.runID) ||
            active.some((r) => r.id === current.id)) && (
            <Results api key={current.id} run={current} onHistory={() => onHistory(current.id)} />
          )}
      </div>
      {scope && row && (
        <FlowSites row={row} sites={sites} refresh={props.refresh} close={() => setScope(false)} onNotice={props.onNotice} />
      )}
      {joint && script && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setJoint(false)
          }}
        >
          <DialogContent className="preset-dialog asset-dialog">
            <ResponseCheckEditor
              source={available(source) ? source?.ref : undefined}
              draft={script}
              edit={props.onAppend}
              close={() => setJoint(false)}
            />
          </DialogContent>
        </Dialog>
      )}
    </main>
  )
}

interface SequenceProps {
  hold: (entry?: Entry) => void
  stale: boolean
  entry: Entry
  source: APIFlowSource
  library: Workspace
  environment: string
  onEnvironment: (value: string) => void
  run: () => void
  onNotice: (text: string) => void
}
function Sequence({ entry, source, hold, stale, library, environment, onEnvironment, run, onNotice }: SequenceProps) {
  const [flow, setFlow] = useState<APIFlow>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ index: number; draft: TestCase }>()
  const [discard, setDiscard] = useState(false)
  const [revision, reload] = useState(0)
  const { caseID, rowID, runID } = source.ref
  useEffect(() => {
    let stale = false
    void Workbench.apiFlow({ caseID, rowID, runID })
      .then((data) => {
        if (!stale) setFlow(data)
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [caseID, rowID, runID, revision])
  async function reuse(indices: number[]) {
    if (!flow?.suggestions?.length || busy || stale) return
    const matches = new Map(flow.suggestions.filter((s) => indices.includes(s.index)).map((s) => [s.index, s]))
    setBusy(true)
    setError('')
    try {
      const next = await Workbench.saveAPIFlow({
        ref: flow.ref,
        version: flow.version,
        steps: flow.steps.map((step, i) => {
          const old = matches.get(i)
          return old ? { ...step, request: old.request, disabled: old.disabled } : step
        }),
      })
      setFlow(next)
      onNotice('已复用 ' + matches.size + ' 条调用配置，请核对变量依赖和新增请求')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  async function save(index: number, patch: Partial<APIFlowStep>) {
    if (!flow || busy || stale || !available(source)) return
    setBusy(true)
    setError('')
    try {
      const updated = await Workbench.saveAPIFlow({
        ...flow,
        steps: flow.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)),
      })
      setFlow(updated)
      if (editing) onNotice('调用配置已保存')
      finishEditing()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  function finishEditing() {
    setEditing(undefined)
    hold(undefined)
  }
  function close() {
    if (busy || !editing) return
    if (JSON.stringify(editing.draft.api) !== JSON.stringify(flow?.steps[editing.index]?.request)) setDiscard(true)
    else finishEditing()
  }
  const enabled = flow?.steps.filter((s) => !s.disabled) ?? []
  const pending = enabled.filter((s) => issue(entry, s)).length
  const writes = enabled.filter((s) => apiWrite(s.call.method)).length
  return (
    <>
      {error && !editing && (
        <Message>
          {error}
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setError('')
              reload((x) => x + 1)
            }}
          >
            重新加载
          </Button>
        </Message>
      )}
      {!flow && !error && <Spinner />}
      {flow && (
        <>
          <div className="flow-toolbar">
            <strong>
              调用顺序{' '}
              <span>
                {enabled.length} / {flow.steps.length}
              </span>
            </strong>
            {pending > 0 && <span className="api-required">{pending} 项待补充</span>}
            {writes > 0 && <span className="api-required">{writes} 项写入</span>}
            <Button size="sm" onClick={run} disabled={busy || !enabled.length || !!pending || !available(source) || !!error}>
              <Play fill="currentColor" />
              运行动线
            </Button>
          </div>
          <p className="api-note">
            按发起顺序逐项执行，失败后跳过后续调用。仅保留路径模板和参数名，请补充测试值、请求体和认证。不会复用浏览器登录状态。
          </p>
          {source.status !== 'passed' && <p className="api-warning">来源用例未通过，以下仅包含当时已发起的调用。</p>}
          {!!flow.suggestions?.length && <ReuseCalls flow={flow} apply={reuse} busy={busy || stale || !available(source)} />}
          <ol className="flow-steps">
            {flow.steps.map((step, i) => {
              const call = step.call
              const missing = issue(entry, step)
              return (
                <li className="flow-step" key={i} data-disabled={step.disabled}>
                  <span className="flow-index">{i + 1}</span>
                  <Checkbox
                    aria-label={'启用调用 ' + (i + 1)}
                    disabled={busy || !available(source)}
                    checked={!step.disabled}
                    onCheckedChange={(v) => void save(i, { disabled: !v })}
                  />
                  <button
                    className="flow-edit"
                    aria-label={'配置调用 ' + (i + 1) + ' ' + call.method + ' ' + call.path}
                    disabled={busy || !available(source)}
                    onClick={() => {
                      hold(entry)
                      setError('')
                      setEditing({ index: i, draft: stepCase(entry, step) })
                    }}
                  >
                    <span className="flow-method">
                      <b className="api-method" data-method={call.method}>
                        {call.method}
                      </b>
                      <code>
                        {call.origin}
                        {call.path}
                      </code>
                    </span>
                    <span className="flow-meta">
                      {call.step > 0 && (
                        <span className="flow-action" title={step.action}>
                          步骤 {call.step}
                          {step.action && ' · ' + step.action}
                        </span>
                      )}
                      <span className={call.failed || call.status >= 400 ? 'console-negative' : ''}>
                        {call.status ? 'HTTP ' + call.status : call.failed ? '请求失败' : '未收到响应'}
                      </span>
                      {call.status > 0 && <span>{call.elapsed} ms</span>}
                      <span>{step.request.assertions.filter((a) => !a.disabled).length || 1} 项断言</span>
                    </span>
                    <span className="flow-edit-label">
                      {step.disabled ? (
                        '已停用'
                      ) : missing ? (
                        <span className="api-required" title={missing}>
                          待补充
                        </span>
                      ) : (
                        '配置'
                      )}
                      <ChevronRight />
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </>
      )}
      {editing && flow && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) close()
          }}
        >
          <DialogContent className="preset-dialog flow-dialog" showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>
                配置调用 {editing.index + 1} · {entry.label}
              </DialogTitle>
              <DialogDescription>
                方法与路径来自端到端执行。参数值和请求体仅填写测试数据，密钥请在「认证」中设置。
              </DialogDescription>
            </DialogHeader>
            {stale && <Message>来源记录已更新。本次编辑已保留，请复制需要的内容并关闭窗口，再打开最新动线。</Message>}
            <APIEditor
              flow={{ ref: source.ref, position: editing.index + 1 }}
              draft={editing.draft}
              edit={(draft) => setEditing({ ...editing, draft })}
              request={editing.draft.api!}
              environments={library.environments ?? []}
              environment={environment}
              setEnvironment={onEnvironment}
              busy={busy || stale || !available(source)}
            />
            {error && <Message onClose={() => setError('')}>{error}</Message>}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={close}>
                取消
              </Button>
              <Button
                disabled={busy || stale || !available(source) || !!apiSaveIssue(editing.draft)}
                onClick={() => void save(editing.index, { request: editing.draft.api! })}
              >
                {busy ? <Spinner /> : <Save />}保存调用
              </Button>
            </DialogFooter>
            {discard && (
              <Confirm
                title="放弃调用更改？"
                description="关闭后将丢失本次尚未保存的配置。"
                action="放弃更改"
                onClose={() => setDiscard(false)}
                onConfirm={() => {
                  setDiscard(false)
                  finishEditing()
                }}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

function FlowSites({
  row,
  sites,
  refresh,
  close,
  onNotice,
}: {
  row: TestCase
  sites: string[]
  refresh: Props['refresh']
  close: () => void
  onNotice: Props['onNotice']
}) {
  const [text, setText] = useState(sites.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const origin = URL.canParse(row.url) ? new URL(row.url).origin : ''
  async function save() {
    setBusy(true)
    try {
      await Workbench.saveAPIFlowSites({
        caseID: row.id,
        origin,
        projectID: row.projectID || '',
        sites: text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      })
      await refresh()
      onNotice('已保存站点范围，下次运行来源用例时生效')
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close()
      }}
    >
      <DialogContent className="preset-dialog" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>站点范围 · {row.name}</DialogTitle>
          <DialogDescription>
            默认记录实际入口站点。前后端分离时，可添加该用例访问的测试后端。保存不会发送请求。
          </DialogDescription>
        </DialogHeader>
        <p className="console-hint">
          入口站点 <code>{origin}</code>
        </p>
        <label className="preset-field">
          附加站点
          <Textarea
            aria-label="附加站点"
            rows={4}
            spellCheck={false}
            placeholder="https://api.example.com"
            value={text}
            onChange={(e) => {
              setError('')
              setText(e.target.value)
            }}
          />
        </label>
        <p className="console-hint">
          每行一个已获授权的测试站点，最多 16
          个。请填写完整的协议、域名和端口，不含路径和通配符。仅记录请求方法、路径模板、参数名与执行状态，不读取正文或登录信息。
        </p>
        {error && <Message>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={busy || !origin}>
            {busy ? <Spinner /> : <Save />}保存范围
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
function ReuseCalls({ flow, apply, busy }: { flow: APIFlow; apply: (indices: number[]) => Promise<void>; busy: boolean }) {
  const [selected, choose] = useState<number[]>([])
  return (
    <details className="suite-options">
      <summary>重新采集 · 可复用 {flow.suggestions?.length} 条旧配置</summary>
      <p>仅列出同一行、站点和请求结构下唯一匹配的已配置调用。其余请求需重新核对。保存后不会自动发送请求，上传文件需重新选择。</p>
      {flow.suggestions?.map((s) => (
        <div key={s.index} className="console-actions">
          <label>
            <Checkbox
              disabled={busy}
              checked={selected.includes(s.index)}
              onCheckedChange={(on) => choose(on ? [...selected, s.index] : selected.filter((n) => n !== s.index))}
            />
            原第 {s.previous + 1} 项 → 第 {s.index + 1} 项 · {s.request.method} {flow.steps[s.index]?.call.path} ·{' '}
            {s.disabled ? '停用' : '启用'}
          </label>
          <details>
            <summary>核对参数和断言</summary>
            <pre className="api-target">{JSON.stringify(s.request, null, 2)}</pre>
          </details>
        </div>
      ))}
      <Button size="sm" variant="outline" disabled={busy || !selected.length} onClick={() => void apply(selected)}>
        保存选中的 {selected.length} 条配置
      </Button>
    </details>
  )
}
