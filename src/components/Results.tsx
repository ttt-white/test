import { browserLabel, dateText, duration, runLabel, running, timeText } from '@/desktop'
import { cn } from '@/lib/utils'
import type { Run, SearchHit } from '@/mygo'
import {
  ArrowUpRight,
  ChevronRight,
  Clock3,
  CodeXml,
  FileText,
  Film,
  History,
  Image,
  MonitorCheck,
  Terminal,
  Video,
} from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { explainFailure } from '../../e2e/failures'
import type { Panel, ReportPage } from './ReportViewer'
import { Elapsed, Message, Status } from './shared'
import { Button } from './ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'

const ReportViewer = lazy(() => import('./ReportViewer').then((m) => ({ default: m.ReportViewer })))
function IdleGraphic() {
  return (
    <svg aria-hidden="true" viewBox="0 0 126 92" className="idle-graphic" fill="none">
      <ellipse cx="63" cy="79" rx="48" ry="5" fill="currentColor" opacity=".09" />
      <g transform="rotate(-8 58 44)">
        <rect x="19" y="14" width="74" height="53" rx="8" fill="var(--soft)" stroke="currentColor" strokeOpacity=".45" />
        <path d="M20 26h72" stroke="currentColor" opacity=".3" />
      </g>
      <rect x="31" y="20" width="76" height="55" rx="8" fill="var(--card)" stroke="currentColor" strokeWidth="1.5" />
      <path d="M31.5 33h75" stroke="currentColor" strokeOpacity=".6" />
      <path d="M39 27h1m5 0h1m5 0h1" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <rect x="39" y="39" width="60" height="30" rx="4" fill="var(--soft)" />
      <circle cx="69" cy="54" r="11" fill="currentColor" />
      <path d="m66 49 8 5-8 5z" fill="white" />
      <path d="M105 5q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8M14 52q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5" fill="currentColor" />
      <circle cx="114" cy="61" r="2" stroke="currentColor" />
      <circle cx="10" cy="32" r="2" fill="currentColor" opacity=".45" />
    </svg>
  )
}
interface ResultProps {
  destination?: SearchHit | undefined
  run: Run | null
  onHistory?: () => void
  onSmoke?: () => void
  headless?: boolean
}
export function Results({ run, onHistory, onSmoke, headless, destination }: ResultProps) {
  const target = destination?.runId === run?.id ? destination : undefined
  const view = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!target) return
    document.querySelector('.history-entry.active')?.scrollIntoView({ block: 'nearest' })
    const details = view.current?.querySelector<HTMLDetailsElement>('.search-target')
    if (!details) return
    details.open = true
    const match = details.querySelector('.search-step') ?? details
    match.scrollIntoView({ block: 'nearest' })
    details.querySelector('summary')?.focus({ preventScroll: true })
  }, [target])
  const active = run?.cases.filter((c) => c.status === 'running').length ?? 0
  const pending = run?.cases.filter((c) => c.status === 'pending').length ?? 0
  const [viewer, setViewer] = useState<Panel | null>(null)
  const open = (kind: ReportPage, index = -1) => setViewer({ kind, index })
  return (
    <section className="surface results-panel" aria-label="执行结果">
      <div className="panel-heading">
        <h2>
          <Terminal />
          执行结果 {run && <Status status={run.status} />}
        </h2>
        {onHistory && (
          <Button variant="ghost" size="sm" onClick={onHistory}>
            运行历史
            <ArrowUpRight data-icon="inline-end" />
          </Button>
        )}
      </div>
      {run ? (
        <div className="run-info">
          <div className="result-meta">
            <span>{runLabel(run)}</span>
            <span>{browserLabel(run)}</span>
            <span>
              <Clock3 />
              {running(run.status) ? <Elapsed start={run.started} /> : duration(run.duration)}
            </span>
            <div className="report-links">
              {run.report && (
                <Button size="sm" variant="outline" onClick={() => open('report')}>
                  <FileText data-icon="inline-start" />
                  测试报告
                </Button>
              )}
              {run.replay && (
                <Button size="sm" variant="outline" onClick={() => open('replay')}>
                  <Film data-icon="inline-start" />
                  Midscene 回放
                </Button>
              )}
              {run.cases.some((c) => c.video) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    open(
                      'video',
                      run.cases.findIndex((c) => !!c.video),
                    )
                  }
                >
                  <Video data-icon="inline-start" />
                  连续录屏
                </Button>
              )}
            </div>
          </div>
          {run.cases.length > 1 && (
            <div className="batch-progress">
              <strong>{run.workers > 1 ? `并行 ${run.workers} 条` : '顺序执行'}</strong>
              <progress value={run.cases.length - active - pending} max={run.cases.length} aria-label="批次完成进度" />
              <span>
                已完成 {run.cases.length - active - pending}/{run.cases.length}
              </span>
              {running(run.status) && (
                <>
                  <span>运行中 {active}</span>
                  <span>等待 {pending}</span>
                </>
              )}
            </div>
          )}
          {run.error && <Message>{run.error}</Message>}
          <div className="case-results" ref={view} aria-live="polite">
            {run.cases.map((c, i) => (
              <details
                key={run.id + c.id}
                className={cn(target?.caseId === c.id && 'search-target')}
                open={target?.caseId === c.id || run.cases.length === 1 || c.status === 'running' || c.status === 'failed'}
              >
                <summary>
                  <ChevronRight />
                  <strong>{c.name}</strong>
                  {c.mode === 'script' && <small>脚本</small>}
                  {c.mode === 'yaml' && <small>YAML</small>}
                  <Status status={c.status} />
                  <span>{c.status === 'running' ? <Elapsed start={c.started} /> : c.duration > 0 && duration(c.duration)}</span>
                </summary>
                <div className="step-log">
                  {c.steps.map((s, j) => (
                    <div key={j} className={cn(target?.caseId === c.id && target.step === j + 1 && 'search-step')}>
                      <time>{timeText(s.at)}</time>
                      <span>{s.text}</span>
                    </div>
                  ))}
                  {c.error && (
                    <p
                      className={cn('failure-text', target?.caseId === c.id && target.field.startsWith('失败') && 'search-step')}
                    >
                      {explainFailure(c.error)}
                    </p>
                  )}
                  {c.video && run.cases.length > 1 && (
                    <Button variant="link" size="sm" onClick={() => open('video', i)}>
                      <Video data-icon="inline-start" />
                      查看录屏
                    </Button>
                  )}
                  {c.generated && (
                    <Button variant="link" size="sm" onClick={() => open('script', i)}>
                      <CodeXml data-icon="inline-start" />
                      查看生成脚本
                    </Button>
                  )}
                  {c.screenshot && (
                    <Button variant="link" size="sm" onClick={() => open('screenshot', i)}>
                      <Image data-icon="inline-start" />
                      查看截图
                    </Button>
                  )}
                </div>
              </details>
            ))}
          </div>
        </div>
      ) : (
        <Empty className="result-idle">
          <IdleGraphic />
          <EmptyHeader>
            <EmptyTitle>等待运行</EmptyTitle>
            <EmptyDescription>
              {headless ? '无头模式 · 1920 × 1080' : '点击「运行用例」后，在这里查看执行日志和报告。'}
            </EmptyDescription>
            {onSmoke && (
              <Button variant="link" size="sm" onClick={onSmoke}>
                <MonitorCheck data-icon="inline-start" />
                免密钥浏览器自检
                <ChevronRight data-icon="inline-end" />
              </Button>
            )}
          </EmptyHeader>
        </Empty>
      )}
      {viewer && run && (
        <Suspense fallback={null}>
          <ReportViewer run={run} initial={viewer} close={() => setViewer(null)} />
        </Suspense>
      )}
    </section>
  )
}
export function HistoryView({
  destination,
  history,
  current,
  onAnalyze,
  onTasks,
}: {
  destination?: SearchHit | undefined
  history: Run[]
  current: Run | null
  onAnalyze: (id: string) => void
  onTasks: (id: string) => void
}) {
  const [id, setId] = useState(destination?.runId ?? '')
  const entries = current && running(current.status) ? [current, ...history.filter((h) => h.id !== current.id)] : history
  const selected = entries.find((h) => h.id === id) ?? entries[0]
  if (!selected)
    return (
      <main className="single-view">
        <Empty className="surface">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <History />
            </EmptyMedia>
            <EmptyTitle>暂无运行历史</EmptyTitle>
            <EmptyDescription>完成浏览器自检或执行用例后，可在这里查看结果和报告。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </main>
    )
  return (
    <main className="workspace-layout history-view">
      <section className="surface list-panel">
        <div className="list-top">
          <h2>
            运行记录 <span className="total-count">{entries.length}</span>
          </h2>
        </div>
        <div className="case-rows">
          {entries.map((r) => (
            <button
              key={r.id}
              type="button"
              className={cn('history-entry', r.id === selected.id && 'active')}
              onClick={() => setId(r.id)}
            >
              <span>
                <strong>
                  {r.smoke
                    ? '浏览器自检'
                    : r.cases.length > 1
                      ? `${r.workers > 1 ? '并行测试' : '批量测试'} · ${r.cases.length} 条`
                      : r.cases[0]?.name}
                </strong>
                <Status compact status={r.status} />
              </span>
              <small>
                {dateText(r.started)}
                <span>{browserLabel(r, true)}</span>
              </small>
            </button>
          ))}
        </div>
      </section>
      <div className="detail-column">
        <div className="surface batch-tools console-heading">
          <code>{selected.id}</code>
          <div className="console-actions">
            <Button size="sm" variant="ghost" onClick={() => onTasks(selected.id)}>
              查看批次
            </Button>
            {!selected.smoke && (
              <Button size="sm" variant="outline" onClick={() => onAnalyze(selected.id)}>
                测试分析与重跑
              </Button>
            )}
          </div>
        </div>
        <Results key={selected.id} run={selected} destination={destination} />
      </div>
    </main>
  )
}
