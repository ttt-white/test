import '@/styles/regression.css'
import '@/styles/agent.css'
import { APIResult } from './APIResult'
import { browserLabel, dateText, desktop, duration, previewMessage, running } from '@/desktop'
import { failedStep } from '@/lib/evidence'
import { replanningLabel } from '@/lib/replanning'
import { useHistoryPage, useRunDetail, type Paging } from '@/lib/history'
import { cn } from '@/lib/utils'
import { Workbench, type Finding, type Run, type SearchHit, type TaskBoard } from '@/mygo'
import {
  Activity,
  ChartNoAxesCombined,
  ChevronRight,
  Clipboard,
  History,
  Image,
  LocateFixed,
  RotateCcw,
  Square,
  Video,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Repair } from './Repair'
import { Insights } from './Insights'
import { VisualDiff } from './VisualDiff'
import { Pagination } from './Pagination'
import { ReportViewer, Shot } from './ReportViewer'
import { SourcePanel } from './SourcePanel'
import { DetailedResults } from './Results'
import { Elapsed, IconButton, Picker, Status } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Spinner } from './ui/spinner'

const sources: Record<string, string> = {
  trial: '提示词试跑',
  timed: '定时执行',
  desktop: '桌面端',
  e2e: 'E2E',
  cli: 'CLI',
  mcp: 'MCP',
}
function title(r: Run) {
  if (r.suiteName) return r.suiteName + (r.parentID ? ' · 重跑' : '')
  return r.smoke
    ? '浏览器自检'
    : r.cases.length > 1
      ? r.cases[0]?.name + ' 等 ' + r.cases.length + ' 条'
      : r.cases[0]?.name || '测试批次'
}
interface Props extends Paging {
  destination?: SearchHit | undefined
  board: TaskBoard
  history: Run[]
  onError: (e: unknown) => void
  onDraft: (id: string) => void
  onRetry: (run: Run, caseID?: string) => void
  onAnalyze: (id: string) => void
  onTasks: (id: string, caseID?: string, step?: number) => void
  selected: string
  onSelect: (id: string) => void
  onNotice: (message: string) => void
}
function Retry({ run, onRetry }: Pick<Props, 'onRetry'> & { run: Run }) {
  const count = run.cases.filter((c) => c.status === 'failed').length
  if (!count || running(run.status) || run.smoke || run.source === 'trial') return null
  return (
    <Button size="sm" onClick={() => onRetry(run)}>
      <RotateCcw />
      仅重跑失败项 ({count})
    </Button>
  )
}
function NoRuns({ analysis = false }: { analysis?: boolean }) {
  return (
    <Empty className="surface console-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">{analysis ? <ChartNoAxesCombined /> : <Activity />}</EmptyMedia>
        <EmptyTitle>{analysis ? '暂无可分析的记录' : '暂无测试任务'}</EmptyTitle>
        <EmptyDescription>
          {!desktop
            ? previewMessage
            : analysis
              ? '运行用例后，可以比较历史结果、耗时和失败原因。'
              : '从端到端测试、接口测试、CLI 或 MCP 提交任务后，在此查看进度。'}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
export function TaskCenter({
  board,
  history,
  selected,
  onSelect,
  onError,
  onAnalyze,
  onRetry,
  onNotice,
  destination,
  page,
  paginate,
}: Props) {
  const entries = [...(page.offset ? [] : board.active), ...history.filter((r) => !board.active.some((a) => a.id === r.id))]
  const run = entries.find((r) => r.id === selected) ?? entries[0]
  const pending = board.active.reduce((n, r) => n + r.cases.filter((c) => c.status === 'pending').length, 0)
  return (
    <main className="console-page task-center">
      <div className="surface task-stats">
        <span>
          <Activity />
          活动批次 <b>{board.active.length}</b>
        </span>
        <span>
          并行占用{' '}
          <b>
            {board.used} / {board.limit}
          </b>
        </span>
        <span>
          等待用例 <b>{pending}</b>
        </span>
        <span className="console-hint">关闭窗口后，已提交的任务继续执行。</span>
      </div>
      {!!board.notices?.length && (
        <details className="surface timed-logs">
          <summary>定时运行通知 · {board.notices.at(-1)?.text}</summary>
          {board.notices
            .slice()
            .reverse()
            .map((item, index) => (
              <div className="console-actions" key={index}>
                <small>{dateText(item.at)}</small>
                <span>{item.text}</span>
                {item.runID && (
                  <Button size="xs" variant="link" onClick={() => onSelect(item.runID!)}>
                    查看批次
                  </Button>
                )}
              </div>
            ))}
        </details>
      )}
      {!run ? (
        <NoRuns />
      ) : (
        <div className="workspace-layout history-view task-layout">
          <section className="surface list-panel">
            <div className="list-top">
              <h2>
                全部批次 <span className="total-count">{page.total + board.active.length}</span>
              </h2>
            </div>
            <div className="case-rows">
              {entries.map((r) => {
                const done = r.cases.filter((c) => !['running', 'pending'].includes(c.status)).length
                return (
                  <button
                    type="button"
                    className={cn('history-entry', r.id === run.id && 'active')}
                    aria-pressed={r.id === run.id}
                    key={r.id}
                    onClick={() => onSelect(r.id)}
                  >
                    <span>
                      <strong>{title(r)}</strong>
                      <Status status={r.status} compact />
                    </span>
                    <small>
                      {sources[r.source ?? 'desktop']} · {browserLabel(r, true)}
                      <span>{running(r.status) ? <Elapsed start={r.started} /> : dateText(r.started)}</span>
                    </small>
                    {running(r.status) && (
                      <small>
                        <progress value={done} max={r.cases.length} aria-label="批次进度" />
                        {done} / {r.cases.length}
                      </small>
                    )}
                  </button>
                )
              })}
            </div>
            <Pagination page={page} paginate={paginate} />
          </section>
          <div className="detail-column">
            <section className="surface batch-tools">
              <div className="console-heading">
                <h2>{title(run)}</h2>
                <div className="console-actions">
                  {running(run.status) ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={run.status === 'stopping'}
                      onClick={() => void Workbench.stopRun(run.id).catch(onError)}
                    >
                      <Square />
                      {run.status === 'stopping' ? '停止中' : '停止此批次'}
                    </Button>
                  ) : (
                    <>
                      {!run.smoke && (
                        <Button size="sm" variant="outline" onClick={() => onAnalyze(run.id)}>
                          <ChartNoAxesCombined />
                          失败诊断
                        </Button>
                      )}
                      <Retry key={run.id} run={run} onRetry={onRetry} />
                    </>
                  )}
                </div>
              </div>
              <div className="batch-meta">
                <span>{sources[run.source ?? 'desktop']}</span>
                {run.replanningLimit != null && <span>每步重新规划上限 · {replanningLabel(run.replanningLimit)}</span>}
                <span>{dateText(run.started)}</span>
                {run.environmentName && <span>{run.environmentName}</span>}
                <code>{run.id}</code>
                <IconButton
                  icon={Clipboard}
                  label="复制批次 ID"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(run.id)
                      .then(() => onNotice('已复制批次 ID'))
                      .catch(onError)
                  }
                />
                {run.parentID && (
                  <Button variant="link" size="sm" onClick={() => onSelect(run.parentID!)}>
                    查看原批次
                    <ChevronRight />
                  </Button>
                )}
              </div>
            </section>
            <DetailedResults key={run.id} row={run} revision={board.revision} onError={onError} destination={destination} />
          </div>
        </div>
      )}
    </main>
  )
}

type Actions = Pick<Props, 'onTasks' | 'onError' | 'onRetry' | 'onDraft'>
export function Comparison({
  run,
  index,
  previousID,
  close,
  onError,
}: { run: Run; index: number; previousID: string; close: () => void } & Pick<Props, 'onError'>) {
  const images = useRef<HTMLDivElement>(null)
  const previous = useRunDetail(previousID, 0, onError)
  const current = run.cases[index]!
  const prior = previous?.cases.findIndex((c) => c.id === current.id) ?? -1
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="preset-dialog compare-dialog">
        <DialogHeader>
          <DialogTitle>截图对照 · {current.name}</DialogTitle>
          <DialogDescription>对比两次用例结束时的页面。点击图片可查看原图。</DialogDescription>
        </DialogHeader>
        <div className="compare-shots" ref={images}>
          <section>
            <h3>本次执行 · {dateText(run.started)}</h3>
            <Shot runId={run.id} index={index} />
          </section>
          <section>
            <h3>对照记录 {previous && '· ' + dateText(previous.started)}</h3>
            {previous === null ? (
              <p className="console-hint">无法读取对照记录</p>
            ) : !previous ? (
              <Spinner />
            ) : previous.cases[prior]?.screenshot ? (
              <Shot runId={previousID} index={prior} />
            ) : (
              <p className="console-hint">对照记录没有可用截图</p>
            )}
          </section>
        </div>
        {previous?.cases[prior]?.screenshot && <VisualDiff container={images} />}
      </DialogContent>
    </Dialog>
  )
}
const filters = ['新增失败', '持续失败', '恢复通过', '首次执行', '全部']
function priority(f: Finding) {
  if (f.change === '新增失败') return 0
  if (f.change === '持续失败') return 1
  if (f.status === 'failed') return 2
  return f.change === '恢复通过' ? 3 : 4
}
function Findings({ run, base, onError, onTasks, onRetry, onDraft }: { run: Run; base: string } & Actions) {
  const [rows, setRows] = useState<Finding[] | null>()
  const [attempt, retry] = useState(0)
  const [filter, setFilter] = useState('全部')
  const [repair, setRepair] = useState<number>()
  const [video, setVideo] = useState<number>()
  const [shots, setShots] = useState<{ index: number; previousID: string }>()
  useEffect(() => {
    let stale = false
    void Workbench.diagnose(run.id, base)
      .then((data) => {
        if (!stale) setRows(data.slice().sort((a, b) => priority(a) - priority(b)))
      })
      .catch((e) => {
        if (!stale) {
          setRows(null)
          onError(e)
        }
      })
    return () => {
      stale = true
    }
  }, [run.id, base, onError, attempt])
  if (rows === null)
    return (
      <section className="surface console-section">
        <div className="console-actions">
          <span>读取诊断记录失败</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setRows(undefined)
              retry((v) => v + 1)
            }}
          >
            重新加载
          </Button>
        </div>
      </section>
    )
  if (!rows)
    return (
      <div className="loading">
        <Spinner />
        正在比较运行结果
      </div>
    )
  const byId = new Map(run.cases.map((c, i) => [c.id, i]))
  const passed = rows.filter((f) => f.status === 'passed').length
  const failed = rows.filter((f) => f.status === 'failed').length
  const matches = rows.filter((f) => filter === '全部' || f.change === filter)
  return (
    <section className="surface console-section diagnosis">
      <div className="console-heading">
        <h2>
          <ChartNoAxesCombined />
          {title(run)}{' '}
          <span className="console-hint">
            {run.environmentName || (run.cases.some((c) => c.origin) ? '用例原址' : '历史站点未知')}
          </span>
        </h2>
        <Button variant="ghost" size="sm" onClick={() => onTasks(run.id)}>
          查看报告
          <ChevronRight />
        </Button>
      </div>
      <div className="analysis-summary">
        <span>
          共 <b>{rows.length}</b> 条
        </span>
        <span>
          通过 <b>{passed}</b>
        </span>
        <span>
          失败 <b>{failed}</b>
        </span>
        {passed + failed < rows.length && (
          <span>
            未完成 <b>{rows.length - passed - failed}</b>
          </span>
        )}
        <span>
          通过率 <b>{((100 * passed) / Math.max(1, rows.length)).toFixed(1)}%</b>
        </span>
        <span>{duration(run.duration)}</span>
        <span>{run.model || '免模型'}</span>
        {run.replanningLimit != null && <span>每步重新规划上限 · {replanningLabel(run.replanningLimit)}</span>}
      </div>
      <div className="console-actions" role="group" aria-label="按变化筛选">
        {filters.map((change) => (
          <Button
            key={change}
            variant={filter === change ? 'secondary' : 'ghost'}
            aria-pressed={change === filter}
            size="sm"
            onClick={() => setFilter(change)}
          >
            {change} {change === '全部' ? rows.length : rows.filter((f) => f.change === change).length}
          </Button>
        ))}
      </div>
      {!matches.length && <p className="console-hint">当前批次没有{filter}的用例</p>}
      {matches.map((f) => {
        const index = byId.get(f.caseId)
        if (index === undefined) return null
        const c = run.cases[index]!
        const failure = failedStep(c)
        return (
          <article key={f.caseId} className="finding-row">
            <div className="console-heading">
              <h2>
                <Status status={f.status} compact />
                {f.name}
              </h2>
              <div className="console-actions">
                {f.failure && <strong className="console-negative">{f.failure}</strong>}
                {f.previousId ? (
                  <Button
                    size="xs"
                    variant="link"
                    title="查看对比基准中的同一用例"
                    onClick={() => onTasks(f.previousId, f.caseId)}
                  >
                    {f.change}
                  </Button>
                ) : (
                  <span className="console-hint">{f.change}</span>
                )}
              </div>
            </div>
            <div className="batch-meta">
              {c.api ? (
                <APIResult stats={c.api} />
              ) : (
                <>
                  <span>{c.origin || '历史站点未知'}</span>
                  <span>{c.mode === 'script' ? '脚本' : c.mode.toUpperCase()}</span>
                </>
              )}
              <span>{f.version.slice(0, 8) || '旧版本'}</span>
              {f.changed && <span className="change-warning">用例版本有变更</span>}
              {f.modelChanged && <span className="change-warning">运行模型有变更</span>}
              <span>{duration(f.duration)}</span>
              {f.previousId && (
                <span className={f.delta > 0 ? 'console-negative' : 'console-positive'}>
                  {f.delta > 0 ? '+' : f.delta < 0 ? '−' : ''}
                  {duration(Math.abs(f.delta))}
                </span>
              )}
            </div>
            {f.status === 'failed' && (
              <div className="finding-failure">
                <strong>
                  {failure ? '第 ' + failure.index + ' 步 · ' + failure.step.text : '定位信息不足，无法确定具体失败步骤'}
                </strong>
                {c.error && <p>{c.error}</p>}
                <small>{f.advice}</small>
              </div>
            )}
            <SourcePanel runID={run.id} item={c} />
            <div className="console-actions">
              <Button variant="outline" size="sm" onClick={() => onTasks(run.id, c.id, failure?.index)}>
                <LocateFixed />
                {failure ? '定位步骤' : '用例详情'}
              </Button>
              {c.video && c.status === 'failed' && (
                <Button
                  variant="outline"
                  size="sm"
                  title={failure ? '跳到失败前 3 秒' : '从头播放'}
                  onClick={() => setVideo(index)}
                >
                  <Video />
                  失败录屏
                </Button>
              )}
              {f.lastPassedId && (
                <Button size="sm" variant="ghost" onClick={() => onTasks(f.lastPassedId, c.id)}>
                  <History />
                  最近通过 · {dateText(f.lastPassedAt)}
                </Button>
              )}
              {(base ? f.previousId : f.lastPassedId) && c.screenshot && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShots({ index, previousID: base ? f.previousId : f.lastPassedId })}
                >
                  <Image />
                  {base ? '基准截图对照' : '截图对照'}
                </Button>
              )}
              {run.source !== 'trial' &&
                c.status === 'failed' &&
                c.mode !== 'api' &&
                !c.id.startsWith('yaml-path-') &&
                !c.id.startsWith('yaml-file-') && (
                  <Button size="sm" variant="ghost" onClick={() => setRepair(index)}>
                    修复建议
                  </Button>
                )}
              {run.source !== 'trial' && c.status === 'failed' && (
                <Button size="sm" variant="ghost" onClick={() => onRetry(run, c.id)}>
                  <RotateCcw />
                  重跑
                </Button>
              )}
            </div>
          </article>
        )
      })}
      <p className="console-hint">
        仅比较用例 ID、实际站点、浏览器和执行模式一致的记录。未完成的用例不作为基准。最近通过始终指本次执行之前的记录。
      </p>
      {video !== undefined && (
        <ReportViewer run={run} initial={{ kind: 'video', index: video }} close={() => setVideo(undefined)} />
      )}
      {repair !== undefined && <Repair run={run} index={repair} close={() => setRepair(undefined)} onDraft={onDraft} />}
      {shots && <Comparison run={run} {...shots} close={() => setShots(undefined)} onError={onError} />}
    </section>
  )
}
function runOption(r: Run) {
  return {
    value: r.id,
    label: [dateText(r.started), r.environmentName, browserLabel(r, true), title(r), r.id.slice(0, 5)]
      .filter(Boolean)
      .join(' · '),
  }
}
function AnalysisRun({
  row,
  page,
  paginate,
  history,
  onSelect,
  onRetry,
  onTasks,
  onError,
  board,
  onDraft,
}: Props & { row: Run }) {
  const run = useRunDetail(row.id, board.revision, onError)
  const [base, setBase] = useState('auto')
  const baselines = useHistoryPage(board.revision, onError, true, row.id)
  const options = [{ value: 'auto', label: '自动匹配最近记录' }, ...baselines.page.rows.map(runOption)]
  const selected = options.some((o) => o.value === base) ? base : 'auto'
  return (
    <>
      <section className="surface console-section analysis-filters">
        <div className="analysis-picker">
          <strong>分析批次</strong>
          <Picker label="分析批次" value={row.id} options={history.map(runOption)} onChange={onSelect} />
          <Pagination page={page} paginate={paginate} label="分析批次" />
        </div>
        <div className="analysis-picker">
          <strong>对比基准</strong>
          <Picker label="对比基准" value={selected} options={options} onChange={setBase} />
          <Pagination
            page={baselines.page}
            paginate={(offset) => {
              setBase('auto')
              baselines.paginate(offset)
            }}
            label="对比基准"
          />
        </div>
        <Retry run={row} onRetry={onRetry} />
      </section>
      {run === null ? (
        <p className="console-hint">无法读取该批次，请刷新历史记录或选择其他批次。</p>
      ) : run ? (
        <Findings
          key={row.id + selected}
          run={run}
          base={selected === 'auto' ? '' : selected}
          onTasks={onTasks}
          onError={onError}
          onRetry={onRetry}
          onDraft={onDraft}
        />
      ) : (
        <div className="loading">
          <Spinner />
          正在读取批次
        </div>
      )}
    </>
  )
}
export function TestAnalysis(props: Props & { view: 'diagnose' | 'flaky' | 'usage' }) {
  const { view } = props
  const runs = props.history.filter((r) => !r.smoke)
  const row = runs.find((r) => r.id === props.selected) ?? runs[0]
  return (
    <main className="console-page">
      {view === 'diagnose' ? (
        row ? (
          <AnalysisRun {...props} row={row} key={row.id} />
        ) : (
          <NoRuns analysis />
        )
      ) : (
        <Insights
          key={view}
          flaky={view === 'flaky'}
          revision={props.board.revision}
          onTasks={props.onTasks}
          onError={props.onError}
        />
      )}
    </main>
  )
}
