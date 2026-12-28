import { browserLabel, dateText, duration, errorText, running, timeText } from '@/desktop'
import { canReadDraft, failedStep, separateCaseError } from '@/lib/evidence'
import { useRunDetail } from '@/lib/history'
import { cn } from '@/lib/utils'
import { Workbench, type CaseResult, type Finding, type ObservedCall, type Run, type Step } from '@/mygo'
import '@/styles/execution.css'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronDown,
  ChevronsDown,
  ChevronUp,
  Clock3,
  FileText,
  Filter,
  History,
  Maximize2,
  Minimize2,
  PanelRight,
  Pause,
  Pin,
  PinOff,
  RotateCw,
  ScanSearch,
  WandSparkles,
  X,
} from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { explainFailure } from '../../e2e/failures'
import type { Panel } from './ReportViewer'
import { RuntimeIndicator } from './WorkspaceLayout'
import { Elapsed, IconButton, Message, Status } from './shared'
import { Button } from './ui/button'
const SourcePanel = lazy(() => import('./SourcePanel').then((m) => ({ default: m.SourcePanel })))

const Comparison = lazy(() => import('./Tasks').then((m) => ({ default: m.Comparison })))
const Repair = lazy(() => import('./Repair').then((m) => ({ default: m.Repair })))
const ReportViewer = lazy(() => import('./ReportViewer').then((m) => ({ default: m.ReportViewer })))
const RecordingPlayer = lazy(() => import('./RecordingPlayer'))
const Shot = lazy(() => import('./ReportViewer').then((m) => ({ default: m.Shot })))
const ReportExport = lazy(() => import('./ReportExport').then((m) => ({ default: m.ReportExport })))

type Props = {
  run: Run
  draftID: string
  missing: string[]
  checked: boolean
  onError: (e: unknown) => void
  onHistory: () => void
  onAnalyze: (id: string) => void
  onRetry: (run: Run, id: string) => void
  onDraft: (id: string) => void
  onInspect: () => void
  onHold: (id: string) => void
  collapsed: boolean
  toggle: () => void
  expanded: boolean
  expand: () => void
}
type Position = { index: number; step: number; requestKey?: string }
type Row = Position & {
  key: string
  item: CaseResult
  entry?: Step
  request?: ObservedCall
  order: number
  at: number
  status: string
}
const tabs = ['执行步骤', '日志', '请求摘要', '运行报告'] as const
const views = ['详情', '截图', '录屏', '请求', '历史'] as const
function timeline(run: Run, requests: boolean, failures: boolean) {
  const rows: Row[] = []
  for (const [index, item] of run.cases.entries()) {
    const base = { index, item }
    if (requests) {
      for (const [i, request] of (item.capture?.calls ?? []).entries()) {
        const failed = request.failed || request.status >= 400
        if (!failures || failed)
          rows.push({
            ...base,
            key: index + '-r' + i,
            request,
            at: request.at,
            step: request.step,
            order: 0,
            status: failed ? 'failed' : 'passed',
          })
      }
      continue
    }
    for (const [i, entry] of item.steps.entries()) {
      if (failures && entry.status !== 'failed') continue
      rows.push({
        ...base,
        key: index + '-s' + i,
        entry,
        step: i + 1,
        at: entry.at,
        order: entry.order ?? 0,
        status: entry.status || item.status,
      })
    }
    if ((!item.steps.length || (item.status === 'failed' && !failedStep(item))) && (!failures || item.status === 'failed')) {
      rows.push({ ...base, key: index + '-case', step: 0, at: item.started || run.started, order: 0, status: item.status })
    }
  }
  return rows.sort((a, b) => (a.order && b.order ? a.order - b.order : a.at - b.at || a.index - b.index))
}
// Only split explicit assertion fields. Legacy, truncated and non-assertion
// messages remain inspectable verbatim without guessing expected values.
function FailureMessage({ error }: { error: string }) {
  const message = explainFailure(error)
  const pair = message.match(
    /\bExpected(?: string| pattern| value)?:\s*(.+?)\s+Received(?: string| value)?:\s*(.+?)(?:\s+Call log:|$)/i,
  )
  if (!pair) return <pre className="step-error">{message}</pre>
  return (
    <div className="assertion-error">
      <dl>
        <dt>预期</dt>
        <dd>{pair[1]}</dd>
        <dt>实际</dt>
        <dd>{pair[2]}</dd>
      </dl>
      <details>
        <summary>错误详情</summary>
        <pre className="step-error">{message}</pre>
      </details>
    </div>
  )
}
function Call({ call }: { call: ObservedCall }) {
  return (
    <span className="observed-call">
      <strong>{call.method}</strong> <code>{call.path}</code> <span>{call.status || '未响应'}</span>{' '}
      <small>{duration(call.elapsed)}</small>
    </span>
  )
}
const StepVideo = memo(function StepVideo({ runID, index, offset }: { runID: string; index: number; offset: number }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let stale = false
    void Workbench.mediaURL(runID, 'video', index)
      .then((value) => {
        if (!stale) setUrl(value)
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [runID, index])
  if (error) return <Message>{error}</Message>
  if (!url) return null
  return (
    <Suspense fallback={null}>
      <RecordingPlayer
        aria-label="步骤录屏"
        src={url}
        offset={offset}
        onError={() => setError('当前系统无法播放此录屏，请检查文件或系统转码工具。')}
      />
    </Suspense>
  )
})
const rowHeight = 32
function StepList({
  rows,
  active,
  follow,
  log,
  positions,
  scrollKey,
  onPick,
  onPause,
}: {
  rows: Row[]
  active: Position
  follow: boolean
  log: boolean
  positions: Map<string, number>
  scrollKey: string
  onPick: (row: Row) => void
  onPause: () => void
}) {
  'use no memo'
  const root = useRef<HTMLDivElement>(null)
  const getItemKey = useCallback((i: number) => rows[i]!.key, [rows])
  // TanStack Virtual mutates this instance on scroll. Read it inside this
  // uncompiled component and never pass it through a memoized child.
  // eslint-disable-next-line react-hooks/incompatible-library
  const windowed = useVirtualizer({
    count: rows.length,
    getScrollElement: () => root.current,
    estimateSize: () => rowHeight,
    getItemKey,
    overscan: 5,
  })
  const selected = rows.findIndex(
    (r) =>
      r.index === active.index && r.step === active.step && (!r.request || !active.requestKey || r.key === active.requestKey),
  )
  // A hidden pane reports zero height. Wait for the virtualizer to measure
  // it again before following the active step or restoring a manual offset.
  const height = windowed.scrollRect?.height ?? 0
  useLayoutEffect(() => {
    if (!height || !root.current) return
    if (follow && selected >= 0) windowed.scrollToIndex(selected, { align: 'auto' })
    else root.current.scrollTop = positions.get(scrollKey) ?? 0
  }, [selected, follow, height, windowed, positions, scrollKey])

  return (
    <div
      className="step-viewport"
      ref={root}
      onScroll={({ currentTarget }) => {
        if (currentTarget.clientHeight) positions.set(scrollKey, currentTarget.scrollTop)
      }}
      onWheel={onPause}
      onTouchMove={onPause}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        const current = Number((e.target as HTMLElement).closest('[data-position]')?.getAttribute('data-position'))
        const next = Math.max(0, Math.min(rows.length - 1, current + (e.key === 'ArrowUp' ? -1 : 1)))
        e.preventDefault()
        onPause()
        windowed.scrollToIndex(next, { align: 'auto' })
        requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[data-position="' + next + '"]')?.focus())
      }}
    >
      {!rows.length && <p className="no-steps">当前没有匹配的记录</p>}
      <div style={{ height: windowed.getTotalSize(), position: 'relative' }}>
        {windowed.getVirtualItems().map(({ index, start }) => {
          const row = rows[index]!,
            { entry, item, request } = row
          const text = entry?.text || item.error || item.name
          return (
            <button
              key={row.key}
              style={{ transform: 'translateY(' + start + 'px)' }}
              type="button"
              className={cn('timeline-row', row.status === 'failed' && 'failed-step')}
              data-position={index}
              aria-current={index === selected ? 'step' : undefined}
              title={text}
              onClick={() => onPick(row)}
            >
              <Status compact status={row.status} />
              <span className="step-order">{log ? timeText(row.at) : row.order ? '#' + row.order : '—'}</span>
              <span className="step-case">{item.name}</span>
              {request ? (
                <Call call={request} />
              ) : (
                <span className="step-text">
                  {row.step ? row.step + '. ' : ''}
                  {text}
                  {log && entry?.error && ' · ' + entry.error}
                </span>
              )}
              {!request && (
                <span className="step-duration">
                  {row.status === 'running' ? (
                    <Elapsed start={row.at} />
                  ) : (
                    duration(entry?.duration ?? (entry ? 0 : item.duration))
                  )}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
function Execution({
  run,
  draftID,
  onHold,
  missing,
  checked,
  onError,
  onHistory,
  onAnalyze,
  onRetry,
  onDraft,
  onInspect,
  collapsed,
  toggle,
  expanded,
  expand,
}: Props) {
  const [panel, setPanel] = useState<(typeof tabs)[number]>('执行步骤')
  const [view, setView] = useState<(typeof views)[number]>('详情')
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [follow, setFollow] = useState(true)
  const [positions] = useState(() => new Map<string, number>())
  const [pinned, setPinned] = useState<Position>()
  const [requested, setRequested] = useState(draftID)
  if (requested !== draftID) {
    setRequested(draftID)
    setPinned(undefined)
    setFollow(true)
    setOnlyFailed(false)
    setView('详情')
  }
  const [dialog, setDialog] = useState<'compare' | 'repair'>()
  const [viewer, setViewer] = useState<Panel & { previous?: string }>()
  const past = useRunDetail(viewer?.previous ?? '', 0, onError)
  const [findings, setFindings] = useState<Finding[]>([])
  const live = running(run.status)
  const stats = useMemo(() => {
    let passed = 0,
      failed = 0,
      active = 0,
      pending = 0
    for (const item of run.cases) {
      if (item.status === 'passed') passed++
      if (item.status === 'failed') failed++
      if (item.status === 'running') active++
      if (item.status === 'pending') pending++
    }
    return { passed, failed, active, pending, done: run.cases.length - active - pending }
  }, [run.cases])
  const rows = useMemo(() => timeline(run, panel === '请求摘要', onlyFailed), [run, panel, onlyFailed])
  const stepRows = useMemo(
    () => (panel === '请求摘要' || onlyFailed ? timeline(run, false, false) : rows),
    [panel, onlyFailed, run, rows],
  )
  const { target, match, failure } = useMemo(() => {
    // Data-driven cases can produce multiple rows for one editor. Follow the
    // earliest failure in that case, then its last live step, then its first row.
    let failure: Row | undefined,
      recent: Row | undefined,
      first: Row | undefined,
      failed: Row | undefined,
      active: Row | undefined
    for (const row of stepRows) {
      const isFailure = row.status === 'failed' && (row.step === 0 || failedStep(row.item)?.index === row.step)
      if (isFailure) failure ??= row
      if (row.item.status === 'running') recent = row
      if (!draftID || (row.item.baseID || row.item.id) !== draftID) continue
      first ??= row
      if (isFailure) failed ??= row
      if (row.item.status === 'running') active = row
    }
    const match = failed ?? active ?? first
    return {
      target: match?.index ?? failure?.index ?? recent?.index ?? stepRows[stepRows.length - 1]?.index ?? 0,
      match,
      failure,
    }
  }, [stepRows, draftID])
  const index = pinned?.index ?? target
  const item = run.cases[index]
  const step = pinned?.step ?? (item?.status === 'failed' ? (failedStep(item)?.index ?? 0) : (item?.steps.length ?? 0))
  const focusFailure = !!item && item.status === 'failed' && ((!failedStep(item) && !step) || item.failedStep === step)
  const entry = item?.steps[step - 1]
  const finding = findings.find((f) => f.caseId === item?.id)
  const previous = finding?.lastPassedId
  const offset = item && entry ? Math.max(0, (entry.at - (item.videoStarted || item.steps[0]?.at || entry.at)) / 1000) : 0
  const calls = (item?.capture?.calls ?? []).filter((call) => call.step === step)
  useEffect(() => {
    if (live || run.smoke) return
    let stale = false
    void Workbench.diagnose(run.id, '')
      .then((data) => {
        if (!stale) setFindings(data)
      })
      .catch((e) => {
        if (!stale) onError(e)
      })
    return () => {
      stale = true
    }
  }, [run.id, live, run.smoke, onError])
  function showEvidence(tab: (typeof views)[number]) {
    onHold(run.id)
    setView(tab)
  }
  function pick(row: Row) {
    setPinned({ index: row.index, step: row.step, ...(row.request ? { requestKey: row.key } : {}) })
    setFollow(false)
    if (row.request) setView('请求')
    if (expanded) expand()
    onInspect()
  }
  const togglePin = () => {
    if (!pinned) onHold(run.id)
    setPinned(pinned ? undefined : { index, step })
    setFollow(!!pinned)
  }
  function pause() {
    if (follow) {
      setFollow(false)
      onHold(run.id)
    }
  }
  return (
    <>
      <aside className="inspector" aria-label="运行检查器">
        <div className="pane-title">
          <PanelRight />
          <h2>运行检查器</h2>
          <span className="pane-note">
            {pinned ? '已固定' : match ? '当前用例' : failure ? '首个失败' : live ? '执行中' : '已结束'}
          </span>
          <IconButton label={pinned ? '取消固定' : '固定步骤'} onClick={togglePin} icon={pinned ? PinOff : Pin} />
        </div>
        <div className="inspection-tabs" role="group" aria-label="检查内容">
          {views.map((tab) => (
            <button key={tab} type="button" aria-pressed={view === tab} onClick={() => showEvidence(tab)}>
              {tab}
              {tab === '请求' && calls.length ? ' ' + calls.length : ''}
            </button>
          ))}
        </div>
        {item && (
          <div className="inspector-content" key={item.id}>
            <div className="inspector-case">
              <Status status={item.status} />
              <strong>{item.name}</strong>
            </div>
            {item.snapshot && (
              <small className="console-hint">
                {item.snapshot.engine} {item.snapshot.version} · {item.snapshot.platform} · {item.snapshot.width} ×{' '}
                {item.snapshot.height} · DPR {item.snapshot.scale} · {item.snapshot.color === 'dark' ? '深色' : '浅色'}
              </small>
            )}
            {entry ? (
              <div className="inspector-step">
                <h3>
                  第 {step} 步 ·{' '}
                  {entry.status === 'failed'
                    ? (item.failureKind || '执行') + '失败'
                    : entry.status === 'running'
                      ? '运行中'
                      : '执行详情'}
                </h3>
                <p>{entry.text}</p>
                <small>
                  <Clock3 />
                  {timeText(entry.at)} · {duration(entry.duration ?? 0)}
                </small>
              </div>
            ) : (
              <p>
                {item.status === 'failed'
                  ? '未记录可定位的失败步骤。'
                  : step === 0 && pinned
                    ? '此请求没有关联的步骤。'
                    : '等待步骤记录'}
              </p>
            )}
            {view === '详情' && (
              <>
                {entry?.error && <FailureMessage error={entry.error} />}
                {focusFailure && separateCaseError(item) && <FailureMessage error={item.error} />}
                {focusFailure && finding?.advice && <p>{finding.advice}</p>}
                {focusFailure && item.sourceDetails && (
                  <Suspense fallback={null}>
                    <SourcePanel runID={run.id} item={item} />
                  </Suspense>
                )}
                {finding?.change && (
                  <p className="change-label">
                    {finding.change}
                    {finding.changed ? ' · 用例已更新' : ''}
                  </p>
                )}
                {item.screenshot && (
                  <Button size="xs" variant="outline" onClick={() => showEvidence('截图')}>
                    用例结束截图
                  </Button>
                )}
                {item.video && (
                  <Button size="xs" variant="outline" onClick={() => showEvidence('录屏')}>
                    录屏 · {offset.toFixed(1)} s
                  </Button>
                )}
                {!!calls.length && (
                  <button className="inspect-link" onClick={() => showEvidence('请求')}>
                    本步骤关联 {calls.length} 条请求
                  </button>
                )}
                {canReadDraft(run, item) && (
                  <button className="inspect-link" onClick={() => setViewer({ kind: 'script', index })}>
                    {item.generated ? '查看生成脚本' : '从回放恢复脚本'}
                  </button>
                )}
              </>
            )}
            {view === '截图' &&
              (item.screenshot ? (
                <>
                  <h3>用例结束截图</h3>
                  <Suspense fallback={null}>
                    <Shot runId={run.id} index={index} />
                  </Suspense>
                  <button className="inspect-link" onClick={() => setViewer({ kind: 'screenshot', index })}>
                    放大查看
                  </button>
                </>
              ) : (
                <p>未记录用例结束截图</p>
              ))}
            {view === '录屏' &&
              (item.video ? (
                <>
                  <StepVideo key={run.id + ':' + index} runID={run.id} index={index} offset={offset} />
                  <div className="step-video-caption">
                    <span title="时间相对于本条用例的录屏起点">步骤起点 {offset.toFixed(2)} 秒</span>
                    <button className="inspect-link" onClick={() => setViewer({ kind: 'video', index })}>
                      打开完整录屏
                    </button>
                  </div>
                </>
              ) : (
                <p>没有可用录屏，请检查保留策略或等待用例结束。</p>
              ))}
            {view === '请求' && (
              <>
                <h3>脱敏请求摘要</h3>
                {calls.length ? (
                  calls.map((call, i) => (
                    <div className="inspector-request" key={i}>
                      <Call call={call} />
                      {Array.isArray(call.query) && call.query.length > 0 && <small>查询参数名 · {call.query.join('、')}</small>}
                    </div>
                  ))
                ) : (
                  <p>没有关联到当前步骤的请求</p>
                )}
                {item.capture?.truncated && <small>此用例的请求记录已截断</small>}
              </>
            )}
            {view === '历史' && (
              <>
                <h3>{finding?.change || '历史对照'}</h3>
                <p>
                  {dateText(run.started)} · {browserLabel(run)} · {duration(item.duration)}
                </p>
                {finding?.changed && <p>当前用例与对照版本不同</p>}
                {previous ? (
                  <button className="inspect-link" onClick={() => setViewer({ kind: 'report', index: -1, previous })}>
                    上次通过 · {dateText(finding.lastPassedAt)}
                  </button>
                ) : (
                  <p>暂无可对照的通过记录</p>
                )}
                {run.parentID && (
                  <button className="inspect-link" onClick={() => onAnalyze(run.parentID!)}>
                    查看原批次诊断
                  </button>
                )}
              </>
            )}
            {previous && item.screenshot && (
              <Button size="xs" variant="outline" onClick={() => setDialog('compare')}>
                <ScanSearch /> 截图对照
              </Button>
            )}
            {run.error && <Message>{run.error}</Message>}
          </div>
        )}
        {!live && !run.smoke && item && (
          <div className="inspect-actions">
            <Button size="xs" variant="ghost" onClick={() => onAnalyze(run.id)}>
              失败诊断
            </Button>
            {run.source !== 'trial' && item.status === 'failed' && (
              <>
                <Button size="xs" variant="outline" onClick={() => setDialog('repair')}>
                  <WandSparkles /> 修复建议
                </Button>
                <Button size="xs" onClick={() => onRetry(run, item.id)}>
                  <RotateCw /> 单条重跑
                </Button>
              </>
            )}
          </div>
        )}
      </aside>
      <section className="execution-panel results-panel" aria-label="执行结果">
        <div className="execution-head">
          <div role="group" aria-label="执行视图">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={panel === tab}
                onClick={() => {
                  onHold(run.id)
                  setPanel(tab)
                  if (collapsed) toggle()
                }}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="execution-controls">
            <IconButton
              label={follow ? '暂停跟随' : '自动跟随'}
              icon={follow ? Pause : ChevronsDown}
              onClick={() => {
                if (follow) pause()
                else {
                  setPinned(undefined)
                  setFollow(true)
                }
              }}
            />
            <Button
              size="xs"
              variant={onlyFailed ? 'secondary' : 'ghost'}
              aria-pressed={onlyFailed}
              aria-label={onlyFailed ? '清空筛选' : '只看失败'}
              onClick={() => {
                onHold(run.id)
                setOnlyFailed(!onlyFailed)
              }}
            >
              {onlyFailed ? <X /> : <Filter />}
              <span>{onlyFailed ? '清空筛选' : '只看失败'}</span>
            </Button>
            <IconButton label="查看运行历史" icon={History} onClick={onHistory} />
            <IconButton
              label={expanded ? '还原执行面板' : '展开执行面板'}
              icon={expanded ? Minimize2 : Maximize2}
              onClick={expand}
            />
            <IconButton
              label={collapsed ? '打开执行面板' : '收起执行面板'}
              icon={collapsed ? ChevronUp : ChevronDown}
              onClick={toggle}
            />
          </div>
        </div>
        {!collapsed &&
          (panel === '运行报告' ? (
            <div className="report-actions">
              <Status status={run.status} />
              <span>
                {run.suiteName || dateText(run.started)} · {run.environmentName || '用例原址'} · 并行 {run.workers} 条
              </span>
              {run.report && (
                <Button size="sm" variant="outline" onClick={() => setViewer({ kind: 'report', index: -1 })}>
                  <FileText /> 测试报告
                </Button>
              )}
              {run.replay && (
                <Button size="sm" variant="outline" onClick={() => setViewer({ kind: 'replay', index: -1 })}>
                  Midscene 回放
                </Button>
              )}
              {!live && (
                <Suspense fallback={null}>
                  <ReportExport run={run} />
                </Suspense>
              )}
            </div>
          ) : (
            <StepList
              rows={rows}
              active={pinned ?? { index, step }}
              follow={follow}
              log={panel === '日志'}
              positions={positions}
              scrollKey={(panel === '请求摘要' ? 'http' : 'steps') + (onlyFailed ? '-failed' : '')}
              onPick={pick}
              onPause={pause}
            />
          ))}
      </section>
      <footer className="workspace-status">
        <RuntimeIndicator missing={missing} checked={checked} />
        <span title={browserLabel(run)}>批次 · {browserLabel(run, true)}</span>
        <progress aria-label="批次完成进度" value={stats.done} max={run.cases.length || 1} />
        <span>
          已完成 {stats.done}/{run.cases.length}
        </span>
        <span className="pass-text">通过 {stats.passed}</span>
        <span className="failure-text">失败 {stats.failed}</span>
        <span>运行中 {stats.active}</span>
      </footer>
      <Suspense fallback={null}>
        {dialog === 'compare' && previous && (
          <Comparison run={run} index={index} previousID={previous} close={() => setDialog(undefined)} onError={onError} />
        )}
        {dialog === 'repair' && <Repair run={run} index={index} close={() => setDialog(undefined)} onDraft={onDraft} />}
        {viewer && (!viewer.previous || past) && (
          <ReportViewer run={viewer.previous && past ? past : run} initial={viewer} close={() => setViewer(undefined)} />
        )}
      </Suspense>
    </>
  )
}
export default memo(Execution)
