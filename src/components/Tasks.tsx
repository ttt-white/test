import { browserLabel, dateText, desktop, duration, previewMessage, running } from '@/desktop'
import { cn } from '@/lib/utils'
import { Workbench, type Finding, type Run, type SearchHit, type TaskBoard } from '@/mygo'
import { Activity, ChartNoAxesCombined, ChevronRight, Clipboard, RotateCcw, Square } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Results } from './Results'
import { Confirm, Elapsed, IconButton, Picker, Status } from './shared'
import { Button } from './ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './ui/empty'
import { Spinner } from './ui/spinner'

const sources: Record<string, string> = { desktop: '桌面端', e2e: 'E2E', cli: 'CLI', mcp: 'MCP' }
function title(r: Run) {
  return r.smoke
    ? '浏览器自检'
    : r.cases.length > 1
      ? r.cases[0]?.name + ' 等 ' + r.cases.length + ' 条'
      : r.cases[0]?.name || '测试批次'
}
interface Props {
  destination?: SearchHit | undefined
  board: TaskBoard
  history: Run[]
  onError: (e: unknown) => void
  onRetry: (run: Run) => void
  onAnalyze: (id: string) => void
  onTasks: (id: string) => void
  selected: string
  onSelect: (id: string) => void
  onNotice: (message: string) => void
}
function Retry({ run, onRetry, onError }: Pick<Props, 'onRetry' | 'onError'> & { run: Run }) {
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const count = run.cases.filter((c) => c.status === 'failed').length
  if (!count || running(run.status) || run.smoke) return null
  async function retry() {
    setPending(true)
    try {
      onRetry(await Workbench.retryFailed(run.id))
    } catch (e) {
      onError(e)
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <Button size="sm" disabled={pending} onClick={() => setConfirm(true)}>
        {pending ? <Spinner /> : <RotateCcw />}仅重跑失败项 ({count})
      </Button>
      {confirm && (
        <Confirm
          title="重跑失败用例？"
          description={`将使用当前保存的用例和模型，在${browserLabel(run)}模式下新建批次。请确认网站操作可以重复执行，AI 调用可能产生费用。`}
          action="确认重跑"
          onClose={() => setConfirm(false)}
          onConfirm={() => void retry()}
        />
      )}
    </>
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
              : '从测试用例、CLI 或 MCP 提交任务后，在此查看进度。'}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
export function TaskCenter({ board, history, selected, onSelect, onError, onAnalyze, onRetry, onNotice, destination }: Props) {
  const entries = [...board.active, ...history.filter((r) => !board.active.some((a) => a.id === r.id))]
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
      {!run ? (
        <NoRuns />
      ) : (
        <div className="workspace-layout history-view task-layout">
          <section className="surface list-panel">
            <div className="list-top">
              <h2>
                全部批次 <span className="total-count">{entries.length}</span>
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
                          测试分析
                        </Button>
                      )}
                      <Retry key={run.id} run={run} onRetry={onRetry} onError={onError} />
                    </>
                  )}
                </div>
              </div>
              <div className="batch-meta">
                <span>{sources[run.source ?? 'desktop']}</span>
                <span>{dateText(run.started)}</span>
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
            <Results key={run.id} run={run} destination={destination} />
          </div>
        </div>
      )}
    </main>
  )
}

function Findings({ run, base, onError, onTasks }: { run: Run; base: string } & Pick<Props, 'onError' | 'onTasks'>) {
  const [rows, setRows] = useState<Finding[]>()
  useEffect(() => {
    let canceled = false
    void Workbench.diagnose(run.id, base)
      .then((data) => {
        if (!canceled) setRows(data)
      })
      .catch((e) => {
        if (!canceled) {
          setRows([])
          onError(e)
        }
      })
    return () => {
      canceled = true
    }
  }, [run.id, base, onError])
  if (!rows)
    return (
      <div className="loading">
        <Spinner />
        正在比较运行结果
      </div>
    )
  const changes = ['新增失败', '持续失败', '恢复通过', '首次执行']
  return (
    <section className="surface console-section">
      <div className="console-heading">
        <h2>
          <ChartNoAxesCombined />
          用例对比
        </h2>
        <Button variant="ghost" size="sm" onClick={() => onTasks(run.id)}>
          查看报告
          <ChevronRight />
        </Button>
      </div>
      <div className="analysis-summary">
        {changes.map((change) => (
          <span key={change}>
            {change} <b>{rows.filter((f) => f.change === change).length}</b>
          </span>
        ))}
      </div>
      <div className="data-scroll">
        <table className="data-table findings-table">
          <thead>
            <tr>
              <th>用例 / 版本</th>
              <th>结果</th>
              <th>变化</th>
              <th>耗时 / 变化</th>
              <th>最近通过</th>
              <th>失败分类与建议</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.caseId}>
                <td>
                  <strong>{f.name}</strong>
                  <small>
                    {f.version.slice(0, 8) || '旧版本'}
                    {f.changed ? ' · 内容有变更' : ''}
                  </small>
                </td>
                <td>
                  <Status status={f.status} />
                </td>
                <td>
                  {f.previousId ? (
                    <Button size="sm" variant="link" title="查看对比批次" onClick={() => onTasks(f.previousId)}>
                      {f.change}
                    </Button>
                  ) : (
                    f.change
                  )}
                </td>
                <td>
                  {duration(f.duration)}
                  {f.previousId && (
                    <small className={f.delta > 0 ? 'console-negative' : 'console-positive'}>
                      {f.delta > 0 ? '+' : f.delta < 0 ? '−' : ''}
                      {duration(Math.abs(f.delta))}
                    </small>
                  )}
                </td>
                <td>
                  {f.lastPassedId ? (
                    <Button variant="link" size="sm" onClick={() => onTasks(f.lastPassedId)}>
                      {dateText(f.lastPassedAt)}
                    </Button>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {f.failure ? (
                    <>
                      <strong className="console-negative">{f.failure}</strong>
                      <small>{f.advice}</small>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="console-hint">
        只比较用例
        ID、浏览器和执行模式一致的记录。耗时按毫秒计算，已停止或中断的用例不会作为基准。分类来自错误信息，详情请查看原报告。
      </p>
    </section>
  )
}
export function TestAnalysis({ selected, history, onSelect, onRetry, onTasks, onError }: Props) {
  const [base, setBase] = useState('auto')
  const runs = history.filter((r) => !r.smoke)
  const run = runs.find((r) => r.id === selected) ?? runs[0]
  if (!run)
    return (
      <main className="console-page">
        <NoRuns analysis />
      </main>
    )
  const options = runs.map((r) => ({
    value: r.id,
    label: dateText(r.started) + ' · ' + browserLabel(r, true) + ' · ' + title(r) + ' · ' + r.id.slice(0, 5),
  }))
  const comparable = runs.filter(
    (r) =>
      r.id !== run.id &&
      r.browser === run.browser &&
      r.cases.some((c) => run.cases.some((row) => row.id === c.id && row.mode === c.mode)),
  )
  const baselines = [
    { value: 'auto', label: '自动匹配最近记录' },
    ...options.filter((o) => comparable.some((r) => r.id === o.value)),
  ]
  const baseID = baselines.some((o) => o.value === base) ? base : 'auto'
  return (
    <main className="console-page">
      <section className="surface console-section analysis-filters">
        <label>
          分析批次
          <Picker
            label="分析批次"
            value={run.id}
            options={options}
            onChange={(value) => {
              onSelect(value)
              setBase('auto')
            }}
          />
        </label>
        <label>
          对比基准
          <Picker label="对比基准" value={baseID} options={baselines} onChange={setBase} />
        </label>
        <Retry key={run.id} run={run} onRetry={onRetry} onError={onError} />
      </section>
      <Findings key={run.id + baseID} run={run} base={baseID === 'auto' ? '' : baseID} onTasks={onTasks} onError={onError} />
    </main>
  )
}
