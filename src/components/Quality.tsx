import { dateText, desktop, duration, errorText, previewMessage } from '@/desktop'
import { projectOptions } from '@/lib/projects'
import { Workbench, type CoverageItem, type QualityPage, type QualityQuery, type QualityStat, type Workspace } from '@/mygo'
import '@/styles/agent.css'
import '@/styles/quality.css'
import '@/styles/regression.css'
import { useEffect, useState, type ReactNode } from 'react'
import { Pagination } from './Pagination'
import { Message, Picker, Segment, Status } from './shared'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

interface Props {
  library: Workspace
  revision: number
  open: (id: string, caseID?: string) => void
}
const percent = (n: number, total: number) => (total ? ((100 * n) / total).toFixed(1) + '%' : '—')
function metrics(items: [string, number | string][]) {
  return (
    <dl className="quality-metrics">
      {items.map(([title, value]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function timings(r: QualityStat) {
  return r.samples ? [r.p50, r.p95, r.max].map((n) => n + ' ms').join(' / ') : '暂无样本'
}
function Counts({ r }: { r: QualityStat }) {
  const total = r.failed + r.passed
  return metrics([
    ['执行总数', total + r.other],
    ['通过率', percent(r.passed, total)],
    ['失败率', percent(r.failed, total)],
    ['首次失败率', percent(r.firstFailed, total - r.retries)],
    ['重跑通过率', percent(r.recovered, r.retries)],
    ['未完成或跳过', r.other],
  ])
}
function Filter({
  label,
  items,
  value,
  onChange,
}: {
  label: string
  items: string[]
  value?: string | undefined
  onChange: (v: string) => void
}) {
  const options = [...new Set(items.filter(Boolean))].sort().map((v) => ({ label: v, value: v }))
  if (!options.length && !value) return null
  return (
    <Picker
      label={label}
      options={[{ label: '全部' + label, value: '*' }, ...options]}
      value={value || '*'}
      onChange={(v) => onChange(v === '*' ? '' : v)}
    />
  )
}
// Keep the same headings and links in narrow windows. Each row exposes
// its column labels alongside the values when there is no room for a grid.
function ResultsTable({
  label,
  columns,
  rows,
  history = false,
}: {
  label: string
  columns: string[]
  rows: ReactNode[][]
  history?: boolean
}) {
  return (
    <div className="data-scroll">
      <table className="data-table" aria-label={label} data-history={history}>
        <thead>
          <tr>
            {columns.map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, i) => (
                <td key={columns[i]}>
                  {i > 0 && (
                    <span className="quality-label" aria-hidden="true">
                      {columns[i]}
                    </span>
                  )}
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function showLatestDay(el: HTMLDivElement | null) {
  if (el) el.scrollLeft = el.scrollWidth
}

function HistoryStats({ library, revision, open }: Props) {
  const [q, query] = useState<QualityQuery>({ days: 30 })
  const [page, setPage] = useState<QualityPage>()
  const [error, setError] = useState('')
  function filter(patch: Partial<QualityQuery>) {
    setPage(undefined)
    setError('')
    query({ ...q, offset: 0, ...patch })
  }
  useEffect(() => {
    let active = true
    void Workbench.quality(q)
      .then((p) => {
        if (active) {
          setPage(p)
          setError('')
        }
      })
      .catch((e) => {
        if (active) setError(errorText(e))
      })
    return () => {
      active = false
    }
  }, [q, revision])
  return (
    <>
      <div className="quality-filters">
        <Picker
          label="时间范围"
          value={String(q.days)}
          options={[7, 30, 90, 0].map((n) => ({ value: String(n), label: n ? '近 ' + n + ' 天' : '全部历史' }))}
          onChange={(v) => filter({ days: Number(v) })}
        />
        <Picker
          label="执行类型"
          value={q.kind || '*'}
          options={[
            { value: '*', label: '全部测试' },
            { value: 'web', label: '网页测试' },
            { value: 'api', label: '接口测试' },
          ]}
          onChange={(v) => filter({ kind: v === '*' ? '' : v })}
        />
        <Picker
          label="按项目筛选"
          options={[{ value: '*', label: '全部项目' }, { value: 'root', label: '未分组' }, ...projectOptions(library.projects)]}
          value={q.projectID || '*'}
          onChange={(v) => filter({ projectID: v === '*' ? '' : v })}
        />
        <Picker
          label="按环境筛选"
          options={[
            { value: '*', label: '全部环境' },
            { value: 'original', label: '用例原址' },
            ...(library.environments ?? []).map((x) => ({ value: x.id, label: x.name })),
          ]}
          value={q.environmentID || '*'}
          onChange={(v) => filter({ environmentID: v === '*' ? '' : v })}
        />
        <Filter
          label="负责人"
          items={library.cases.map((c) => c.owner || '')}
          value={q.owner}
          onChange={(owner) => filter({ owner })}
        />
        <Filter
          label="优先级"
          items={library.cases.map((c) => c.priority || '')}
          value={q.priority}
          onChange={(priority) => filter({ priority })}
        />
        <Filter
          label="标签"
          items={library.cases.flatMap((c) => c.tags?.split(/[，,、\s]+/) ?? [])}
          value={q.tag}
          onChange={(tag) => filter({ tag })}
        />
        {q.failure && (
          <Button size="sm" variant="outline" onClick={() => filter({ failure: '' })}>
            清除分类 · {q.failure}
          </Button>
        )}
      </div>
      {error ? (
        <Message>{error}</Message>
      ) : !page ? (
        <Spinner />
      ) : (
        <>
          <Counts r={page.summary} />
          <p className="console-hint">
            仅通过和失败计入比率。首次执行排除重跑。重跑通过 {page.summary.recovered} / {page.summary.retries}。不含浏览器自检。
          </p>
          <div className="quality-pair">
            <div>
              <h3>用例耗时 · P50 / P95 / 最大值</h3>
              <strong>{timings(page.summary)}</strong>
            </div>
            <div>
              <h3>HTTP 响应耗时 · {page.http.samples} 次</h3>
              <strong>{timings(page.http)}</strong>
            </div>
          </div>
          <h3>
            每日趋势 <small>按完成次数计算通过率，选择日期查看当天最近一次完成的执行</small>
          </h3>
          {page.trend.length ? (
            <div
              className="quality-trend"
              data-short={page.trend.length <= 4}
              role="group"
              aria-label="每日执行量和通过率"
              ref={showLatestDay}
            >
              {page.trend.map((r) => {
                const count = r.passed + r.failed,
                  pass = percent(r.passed, count)
                const rate = count ? pass : '0%'
                return (
                  <button
                    key={r.name}
                    onClick={() => r.runID && open(r.runID, r.caseID)}
                    aria-label={r.name + '，通过 ' + r.passed + ' 次，失败 ' + r.failed + ' 次，查看最近一次执行'}
                    title={r.name + ' · 通过 ' + r.passed + ' · 失败 ' + r.failed + (r.samples ? ' · P95 ' + r.p95 + ' ms' : '')}
                  >
                    <small>{r.name.slice(5)}</small>
                    <span data-empty={!count}>
                      <i style={page.trend.length <= 4 ? { width: rate } : { height: rate }} />
                    </span>
                    <small>{pass}</small>
                    <small>{page.trend.length <= 4 ? '通过 ' + r.passed + ' · 失败 ' + r.failed : count + ' 次'}</small>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="console-hint">所选范围内暂无执行数据。</p>
          )}
          {!!page.failures.length && (
            <>
              <h3>失败分类</h3>
              <div className="console-actions">
                {page.failures.map((r) => (
                  <Button size="sm" variant="outline" key={r.name} onClick={() => filter({ failure: r.name })}>
                    {r.name} · {r.failed}
                  </Button>
                ))}
              </div>
            </>
          )}
          <h3>用例明细 · {page.total} 组</h3>
          <ResultsTable
            label="用例明细"
            history
            columns={['用例和运行环境', '失败 / 完成', '连续失败', '重跑通过', 'P50 / P95 / 最大', '最近执行']}
            rows={page.rows.map((r) => [
              r.name,
              r.failed + ' / ' + (r.failed + r.passed),
              r.streak,
              r.recovered + ' / ' + r.retries,
              timings(r),
              <Button key="run" variant="link" size="sm" onClick={() => r.runID && open(r.runID, r.caseID)}>
                {dateText(r.lastAt ?? 0)} · {r.lastMs < 0 ? '无耗时样本' : duration(r.lastMs)}
              </Button>,
            ])}
          />
          <Pagination label="统计" page={page} paginate={(offset) => filter({ offset })} />
        </>
      )}
    </>
  )
}
function Coverage({ library, revision, open }: Props) {
  const [rows, setRows] = useState<CoverageItem[]>()
  const [failure, setFailure] = useState('')
  const [env, setEnv] = useState('original')
  const [doc, setDoc] = useState('')
  const [project, setProject] = useState('*')
  const [search, setSearch] = useState('')
  const [scope, setScope] = useState('all')
  const [offset, go] = useState(0)
  useEffect(() => {
    let active = true
    void Workbench.coverage(env === 'original' ? '' : env)
      .then((data) => {
        if (active) {
          setRows(data)
          setFailure('')
        }
      })
      .catch((e) => {
        if (active) setFailure(errorText(e))
      })
    return () => {
      active = false
    }
  }, [env, revision])
  const projects = new Map(projectOptions(library.projects).map((item) => [item.value, item.label]))
  const data = (rows ?? []).filter((row) => project === '*' || (row.projectID || 'root') === project)
  const all = data.filter((row) => !doc || row.document === doc)
  const missing = all.filter((row) => !row.cases).length
  const filtered = all.filter(
    (row) =>
      (row.method + ' ' + row.url).toLowerCase().includes(search.trim().toLowerCase()) &&
      (scope === 'all' ||
        (scope === 'missing'
          ? !row.cases
          : scope === 'weak'
            ? !row.business
            : scope === 'failed'
              ? row.last === 'failed'
              : !row.observed)),
  )
  const limit = 40,
    start = offset >= filtered.length ? 0 : offset
  return (
    <>
      <div className="quality-filters">
        <Picker
          label="覆盖环境"
          value={env}
          options={[
            { value: 'original', label: '用例原址' },
            ...(library.environments ?? []).map((e) => ({ value: e.id, label: e.name })),
          ]}
          onChange={(v) => {
            setEnv(v)
            go(0)
            setFailure('')
            setRows(undefined)
          }}
        />
        <Picker
          label="清单所属项目"
          options={[
            { value: '*', label: '全部项目' },
            { value: 'root', label: '顶层' },
            ...Array.from(projects, ([value, label]) => ({ value, label })),
          ]}
          value={project}
          onChange={(v) => {
            setProject(v)
            setDoc('')
            go(0)
          }}
        />
        <Filter
          label="文档"
          value={doc}
          items={data.map((r) => r.document || '')}
          onChange={(v) => {
            setDoc(v)
            go(0)
          }}
        />
        <Picker
          label="覆盖筛选"
          value={scope}
          options={[
            { value: 'all', label: '全部接口' },
            { value: 'missing', label: '未建用例' },
            { value: 'weak', label: '缺业务断言' },
            { value: 'unseen', label: '未观察到调用' },
            { value: 'failed', label: '最近失败' },
          ]}
          onChange={(v) => {
            setScope(v)
            go(0)
          }}
        />
        <Input
          type="search"
          placeholder="搜索方法或路径"
          aria-label="搜索方法或路径"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            go(0)
          }}
        />
      </div>
      {failure ? (
        <Message>{failure}</Message>
      ) : !rows ? (
        <Spinner />
      ) : (
        <>
          {metrics([
            ['文档接口', all.filter((r) => r.document).length],
            ['网页调用过', all.filter((r) => r.observed).length],
            ['已建用例', all.length - missing],
            ['有业务断言', all.filter((r) => r.business).length],
            ['契约校验', all.filter((r) => r.contract).length],
            ['最近通过', all.filter((r) => r.last === 'passed').length],
            ['未建用例', missing],
          ])}
          <p className="console-hint">
            清单按所属项目展示，关联组内及子组中站点、方法与路径模板匹配的网页请求。状态码、耗时和契约校验单独统计。仅展示当前用例版本在所选环境的结果，同一路径的全部用例及其所有数据行通过后才显示通过。
          </p>
          {!filtered.length ? (
            <p className="console-hint">没有匹配的记录。导入 OpenAPI 文档后可查看未建用例的接口。</p>
          ) : (
            <ResultsTable
              label="接口覆盖明细"
              columns={['接口', '网页调用', '用例', '业务断言', '契约', '最近结果']}
              rows={filtered.slice(start, start + limit).map((r) => [
                <div key="route">
                  <strong>
                    {r.method} {r.url}
                  </strong>
                  <small>
                    {r.document || '手工接口'} · {projects.get(r.projectID || '') || '顶层'}
                  </small>
                </div>,
                r.observed ? '已观察' : '—',
                r.cases,
                r.business ? '已配置' : '—',
                r.contract ? '已启用' : '—',
                r.runID ? (
                  <Button key="run" variant="ghost" size="sm" onClick={() => r.runID && open(r.runID, r.caseID)}>
                    <Status status={r.last} />
                  </Button>
                ) : (
                  '—'
                ),
              ])}
            />
          )}
          <Pagination label="接口" page={{ offset: start, total: filtered.length, limit }} paginate={go} />
        </>
      )}
    </>
  )
}
export default function Quality(props: Props) {
  const [view, setView] = useState('history')
  return (
    <main className="console-page">
      <section className="surface console-section quality-panel">
        <div className="console-heading">
          <h2>{view === 'history' ? '回归结果' : '接口覆盖情况'}</h2>
          <Segment
            label="质量维度"
            value={view}
            onChange={setView}
            options={[
              { value: 'history', label: '执行趋势' },
              { value: 'coverage', label: '接口覆盖' },
            ]}
          />
        </div>
        {!desktop ? <p>{previewMessage}</p> : view === 'history' ? <HistoryStats {...props} /> : <Coverage {...props} />}
      </section>
    </main>
  )
}
