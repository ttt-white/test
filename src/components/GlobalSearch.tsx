import '@/styles/search.css'
import { dateText, desktop, errorText } from '@/desktop'
import { projectOptions, projectPaths } from '@/lib/projects'
import { Workbench, type SearchHit, type SearchPage, type SearchQuery, type TaskBoard, type Workspace } from '@/mygo'
import { ArrowUpLeft, ChevronLeft, ChevronRight, ClipboardList, FilePenLine, Folder, History, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Message, Picker, Segment, Status } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const types = [
  { value: 'all', label: '全部' },
  { value: 'run', label: '运行记录' },
  { value: 'case', label: '用例' },
  { value: 'project', label: '项目组' },
  { value: 'draft', label: '草稿' },
]
const draftStatus: Record<string, string> = { pending: '待审核', accepted: '已接受', rejected: '已拒绝' }
const runStatus = {
  failed: '失败',
  passed: '通过',
  running: '运行中',
  pending: '等待中',
  canceled: '已停止',
  interrupted: '已中断',
}
const browserNames: Record<string, string> = { headless: '无头', headed: '可视化', ego: 'ego lite', api: '接口测试' }
const pageSize = 30

// Browser preview only has its own local test library, without service history.
function preview(lib: Workspace, args: SearchQuery): SearchPage {
  const words = args.query.toLowerCase().split(/\s+/).filter(Boolean)
  const rows: SearchHit[] = []
  const paths = projectPaths(lib.projects)
  function add(hit: SearchHit, fields: string[]) {
    const path = paths.get(hit.projectId ?? '') ?? []
    if (args.projectId && !path.some((p) => p.id === args.projectId)) return
    hit.project = path.map((p) => p.name).join(' / ')
    const text = [hit.title, hit.project, hit.caseId, hit.projectId, ...fields].join(' ').toLowerCase()
    if (words.every((w) => text.includes(w))) rows.push(hit)
  }
  if (!args.kind || args.kind === 'project')
    for (const p of lib.projects) add({ kind: 'project', title: p.name, projectId: p.id, field: '', snippet: '' }, [])
  if (!args.kind || args.kind === 'case')
    for (const c of lib.cases)
      add(
        {
          kind: 'case',
          title: c.name,
          projectId: c.projectID ?? '',
          caseId: c.id,
          field: '网址',
          snippet: c.url.split(/[?#]/)[0] ?? '',
        },
        [
          c.url,
          c.steps,
          c.expected,
          c.mode,
          c.yaml,
          c.script,
          c.egoScript,
          c.api?.method ?? '',
          c.mode === 'api' ? '接口测试 HTTP' : '',
        ],
      )
  const offset = args.offset ?? 0
  const nextOffset = Math.min(offset + pageSize, rows.length)
  return { hits: rows.slice(offset, nextOffset), total: rows.length, nextOffset, hasMore: nextOffset < rows.length }
}
function highlight(value: string, pattern: RegExp | null) {
  if (!pattern) return value
  return value.split(pattern).map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))
}
function Result({ hit, pattern }: { hit: SearchHit; pattern: RegExp | null }) {
  const Icon =
    hit.kind === 'project' ? Folder : hit.kind === 'case' ? ClipboardList : hit.kind === 'draft' ? FilePenLine : History
  const type = types.find((t) => t.value === hit.kind)?.label
  const detail = [
    type,
    hit.project,
    hit.at && dateText(hit.at),
    hit.browser && browserNames[hit.browser],
    hit.source && ({ desktop: '桌面端', trial: '提示词试跑' }[hit.source] ?? hit.source.toUpperCase()),
    hit.runId?.slice(0, 8),
  ]
    .filter(Boolean)
    .join(' · ')
  const showSnippet = hit.snippet && hit.snippet !== hit.project && hit.snippet !== hit.title
  return (
    <>
      <Icon aria-hidden="true" />
      <div className="search-summary">
        <div>
          <strong>{highlight(hit.title, pattern)}</strong>
          {hit.kind === 'run' ? (
            <Status status={hit.status ?? 'idle'} />
          ) : (
            hit.kind === 'draft' && <span>{draftStatus[hit.status ?? '']}</span>
          )}
        </div>
        <small>{highlight(detail, pattern)}</small>
        {showSnippet && (
          <p>
            {hit.step ? '第 ' + hit.step + ' 步' : hit.field} · {highlight(hit.snippet, pattern)}
          </p>
        )}
      </div>
      <ArrowUpLeft aria-hidden="true" />
    </>
  )
}

interface Props {
  library: Workspace
  board: TaskBoard
  onChoose: (hit: SearchHit) => void
  close: () => void
}
export default function GlobalSearch({ library, board, onChoose, close }: Props) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [status, setStatus] = useState('all')
  const [project, setProject] = useState('all')
  const [offset, setOffset] = useState(0)
  const [active, setActive] = useState(0)
  const [output, setOutput] = useState<{ request: SearchQuery; page?: SearchPage; error?: string }>()
  const input = useRef<HTMLInputElement>(null)
  const list = useId()
  const projects = useMemo(() => [{ value: 'all', label: '全部项目' }, ...projectOptions(library.projects)], [library.projects])
  const states = [
    { value: 'all', label: '全部状态' },
    ...Object.entries(kind === 'draft' ? draftStatus : runStatus).map(([value, label]) => ({ value, label })),
  ]
  const request = useMemo(
    () => ({
      query: query.trim(),
      kind: kind === 'all' ? '' : kind,
      projectId: project === 'all' ? '' : project,
      status: status === 'all' ? '' : status,
      offset,
      limit: pageSize,
    }),
    [query, kind, status, project, offset],
  )
  const pattern = useMemo(() => {
    const words = query
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 32)
      .map((s) => s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&'))
    return words.length ? new RegExp('(' + words.join('|') + ')', 'gi') : null
  }, [query])
  // Changes to steps and running states do not invalidate the on-disk history.
  // Search again only when a relevant live row changes, not on every poll.
  const live =
    kind === 'all' || kind === 'run'
      ? board.active.map((r) => [r.id, ...r.cases.map((c) => c.status + c.steps.length)].join(':')).join('|')
      : ''
  useEffect(() => {
    let canceled = false
    const timer = setTimeout(
      () => {
        const work = desktop ? Workbench.search(request) : Promise.resolve(preview(library, request))
        void work
          .then((page) => {
            if (!canceled) setOutput({ request, page })
          })
          .catch((e) => {
            if (!canceled) setOutput({ request, error: errorText(e) })
          })
      },
      request.query ? 140 : 0,
    )
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [request, library, board.revision, live])
  const current = output?.request === request ? output : undefined
  const page = current?.page
  const selected = Math.max(0, Math.min(active, (page?.hits.length ?? 1) - 1))
  const selectedId = list + '-' + selected
  const hasResults = Boolean(page?.hits.length)
  useEffect(() => {
    if (hasResults) document.getElementById(selectedId)?.scrollIntoView({ block: 'nearest' })
  }, [hasResults, selectedId, request])
  function reset(n = 0) {
    setOffset(n)
    setActive(0)
  }
  function paginate(n: number) {
    reset(n)
    input.current?.focus()
  }
  function filter(v: string) {
    setKind(v)
    setStatus('all')
    reset()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="global-search" initialFocus={input}>
        <DialogTitle className="sr-only">全局搜索</DialogTitle>
        <DialogDescription className="sr-only">
          输入多个关键词查找项目组、用例、运行历史、错误、步骤和草稿，使用上下键选择并按回车打开。
        </DialogDescription>
        <div className="global-search-input">
          <Search aria-hidden="true" />
          <Input
            ref={input}
            value={query}
            role="combobox"
            aria-label="全局搜索"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={list}
            aria-activedescendant={page?.hits.length ? selectedId : undefined}
            maxLength={256}
            autoComplete="off"
            spellCheck={false}
            placeholder={desktop ? '搜索用例、历史记录、步骤、失败原因…' : '搜索本地项目组或用例…'}
            onChange={(e) => {
              setQuery(e.target.value)
              reset()
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !page?.hits.length) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((selected + (e.key === 'ArrowDown' ? 1 : -1) + page.hits.length) % page.hits.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                onChoose(page.hits[selected]!)
              }
            }}
          />
        </div>
        <div className="search-filters">
          <Segment
            label="搜索范围"
            value={kind}
            options={desktop ? types : types.filter((t) => !['run', 'draft'].includes(t.value))}
            onChange={filter}
          />
          <div>
            <Picker
              label="按项目筛选"
              value={project}
              options={projects}
              onChange={(v) => {
                setProject(v)
                reset()
              }}
            />
            {['run', 'draft'].includes(kind) && (
              <Picker
                label="按状态筛选"
                value={status}
                options={states}
                onChange={(v) => {
                  setStatus(v)
                  reset()
                }}
              />
            )}
          </div>
        </div>
        <div className="search-scroll">
          {!current ? (
            <div className="loading">
              <Spinner /> 正在搜索
            </div>
          ) : current.error ? (
            <Message>{current.error}</Message>
          ) : (
            !page?.hits.length && (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>没有匹配的结果</EmptyTitle>
                  <EmptyDescription>试试其他关键词，或减少筛选条件。</EmptyDescription>
                </EmptyHeader>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery('')
                    setProject('all')
                    filter('all')
                    input.current?.focus()
                  }}
                >
                  清空筛选
                </Button>
              </Empty>
            )
          )}
          <div id={list} role="listbox" aria-label="搜索结果" aria-busy={!current}>
            {page?.hits.map((hit, i) => (
              <div
                key={i}
                id={list + '-' + i}
                role="option"
                aria-selected={i === selected}
                className="search-option"
                onPointerMove={(e) => {
                  if (e.pointerType === 'mouse') setActive(i)
                }}
                onClick={() => onChoose(hit)}
              >
                <Result hit={hit} pattern={pattern} />
              </div>
            ))}
          </div>
        </div>
        <div className="search-foot">
          <span role="status">
            {page &&
              (page.total > pageSize
                ? offset + 1 + '–' + page.nextOffset + ' / ' + page.total + ' 条'
                : '共 ' + page.total + ' 条')}
          </span>
          <span>↑ ↓ 选择 · ↵ 打开 · Esc 关闭</span>
          {page && (page.hasMore || offset > 0) && (
            <div>
              <Button
                size="icon-xs"
                variant="outline"
                aria-label="上一页"
                disabled={!offset}
                onClick={() => paginate(Math.max(0, offset - pageSize))}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon-xs"
                variant="outline"
                aria-label="下一页"
                disabled={!page.hasMore}
                onClick={() => paginate(page.nextOffset)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
