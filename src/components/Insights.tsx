import { dateText, desktop, duration, previewMessage } from '@/desktop'
import { Workbench, type InsightPage } from '@/mygo'
import { Activity, ChartNoAxesCombined } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Pagination } from './Pagination'
import { Picker } from './shared'
import { TokenUsage } from './TokenUsage'
import { Button } from './ui/button'
import { Spinner } from './ui/spinner'

function perSuccess(tokens: number, passed: number) {
  return passed ? (tokens / passed).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) : '—'
}
const periods = [
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
  { value: '0', label: '全部历史' },
]
const dimensions = [
  { value: 'case', label: '按用例' },
  { value: 'project', label: '按项目组' },
  { value: 'model', label: '按模型' },
]
interface Props {
  flaky: boolean
  revision: number
  onTasks: (id: string, caseID?: string) => void
  onError: (e: unknown) => void
}
export function Insights({ flaky, revision, onTasks, onError }: Props) {
  const [days, setDays] = useState('30')
  const [dimension, setDimension] = useState('case')
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState<InsightPage | null>()
  const [attempt, retry] = useState(0)
  const group = flaky ? 'flaky' : dimension
  useEffect(() => {
    if (!desktop) return
    let canceled = false
    void Workbench.insights({ group, days: Number(days), offset })
      .then((d) => {
        if (!canceled) setData(d)
      })
      .catch((e) => {
        if (!canceled) {
          setData(null)
          onError(e)
        }
      })
    return () => {
      canceled = true
    }
  }, [group, days, offset, revision, onError, attempt])
  const summary = data?.summary
  return (
    <section className="surface console-section">
      <div className="console-heading">
        <h2>
          {flaky ? <Activity /> : <ChartNoAxesCombined />}
          {flaky ? '不稳定用例' : 'AI 用量'}
        </h2>
        <div className="console-actions">
          {!flaky && (
            <Picker
              label="统计维度"
              value={dimension}
              options={dimensions}
              onChange={(v) => {
                setData(undefined)
                setDimension(v)
                setOffset(0)
              }}
            />
          )}
          <Picker
            label="统计时间"
            value={days}
            options={periods}
            onChange={(v) => {
              setData(undefined)
              setDays(v)
              setOffset(0)
            }}
          />
        </div>
      </div>
      <p className="console-hint">
        {!desktop
          ? previewMessage
          : flaky
            ? '同一用例版本、环境、站点、浏览器、模式和模型下，通过与失败之间至少切换两次。未完成或条件不全的记录不参与统计。'
            : '统计 AI 用例的累计执行耗时、回放记录的 Token 和重新规划次数。每次通过的消耗为已记录 Token 总量（含失败）除以有用量记录的通过次数。缺失记录不参与计算。'}
      </p>
      {desktop && data === undefined && <Spinner />}
      {data === null && (
        <div className="console-actions">
          <p className="console-hint">读取统计失败</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setData(undefined)
              retry((v) => v + 1)
            }}
          >
            重新加载
          </Button>
        </div>
      )}
      {data && summary && (
        <>
          {data.budget && !flaky && <TokenUsage budget={data.budget} />}
          <div className="analysis-summary">
            <span>
              执行 <b>{summary.executions}</b> 次
            </span>
            {flaky ? (
              <span>
                不稳定 <b>{data.total}</b> 组
              </span>
            ) : (
              <>
                <span>
                  已记录 Token <b>{summary.tokens.toLocaleString()}</b>
                </span>
                <span>
                  有用量 <b>{summary.metered}</b> 次
                </span>
                <span>
                  Token / 通过 <b>{perSuccess(summary.tokens, summary.meteredPassed)}</b>
                </span>
                <span>
                  累计耗时 <b>{duration(summary.duration)}</b>
                </span>
                <span>
                  重新规划 <b>{summary.replans}</b> 次
                </span>
              </>
            )}
          </div>
          {!data.rows.length ? (
            <p className="console-hint">{flaky ? '所选时间内未发现反复变化的用例。' : '所选时间内没有 AI 执行记录。'}</p>
          ) : (
            <div className="data-scroll insight-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{flaky ? '用例与执行条件' : '分组'}</th>
                    <th>执行</th>
                    <th>失败</th>
                    {flaky ? (
                      <>
                        <th>结果切换</th>
                        <th>失败率</th>
                      </>
                    ) : (
                      <>
                        <th>已记录 Token</th>
                        <th>Token / 通过</th>
                        <th>重新规划</th>
                        <th>累计耗时</th>
                      </>
                    )}
                    <th>最近执行</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={i}>
                      <td>
                        <strong>{r.name}</strong>
                        {flaky && (
                          <small>
                            {[
                              r.origin,
                              r.browser === 'api'
                                ? '接口测试'
                                : r.browser === 'ego'
                                  ? 'ego lite'
                                  : r.browser === 'headed'
                                    ? '可视化'
                                    : '无头',
                              r.mode === 'api' ? '' : r.mode,
                              r.model,
                              r.version?.slice(0, 8),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        )}
                      </td>
                      <td>{r.executions}</td>
                      <td>{r.failed}</td>
                      {flaky ? (
                        <>
                          <td>{r.switches}</td>
                          <td>{((100 * r.failed) / r.executions).toFixed(1)}%</td>
                        </>
                      ) : (
                        <>
                          <td>
                            {r.metered ? r.tokens.toLocaleString() : '—'}
                            <small>
                              已记录 {r.metered}/{r.executions}
                            </small>
                          </td>
                          <td>
                            {perSuccess(r.tokens, r.meteredPassed)}
                            <small>通过 {r.meteredPassed} 次有记录</small>
                          </td>
                          <td>{r.replans}</td>
                          <td>{duration(r.duration)}</td>
                        </>
                      )}
                      <td>
                        <Button variant="link" size="sm" onClick={() => onTasks(r.runID, r.caseID)}>
                          {dateText(r.lastAt)}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination label="分析结果" page={data} paginate={setOffset} />
        </>
      )}
    </section>
  )
}
