import { desktop, errorText } from '@/desktop'
import { importDiff } from '@/lib/apiSuggestions'
import { projectOptions } from '@/lib/projects'
import { Workbench, type APIDocument, type APIImportResult, type Project, type TestCase } from '@/mygo'
import '@/styles/agent.css'
import '@/styles/api.css'
import '@/styles/regression.css'
import { FileJson, Import, Link2, TextQuote } from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { Pagination } from './Pagination'
import { Message, Picker, Segment } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const ScriptEditor = lazy(() => import('./ScriptEditor'))
const sources = [
  { value: 'url', label: '文档地址', icon: Link2 },
  { value: 'file', label: '本地文件', icon: FileJson },
  { value: 'json', label: '粘贴 JSON', icon: TextQuote },
]
interface Props {
  cases: TestCase[]
  projects: Project[]
  projectID: string
  close: () => void
  onImport: (result: APIImportResult, projectID: string) => Promise<void>
}
export default function APIImportDialog({ cases, projects, projectID, close, onImport }: Props) {
  const [source, setSource] = useState('url')
  const [url, setURL] = useState('')
  const [raw, setRaw] = useState('')
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [doc, setDoc] = useState<APIDocument>()
  const [base, setBase] = useState<string>()
  const [project, setProject] = useState(projectID)
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState(new Set<number>())
  const [sync, setSync] = useState(false)
  const diff = useMemo(
    () => (doc ? importDiff(doc, project, projects, cases, base) : undefined),
    [base, cases, doc, project, projects],
  )
  const options = [{ value: 'root', label: '顶层' }, ...projectOptions(projects)]
  const groups = useMemo(() => {
    const result = new Map<string, number[]>()
    const terms = search.toLowerCase().trim().split(/\s+/)
    doc?.operations.forEach((op, i) => {
      const text = [op.tag, op.name, op.path, op.request.method].join(' ').toLowerCase()
      if (!terms.every((word) => text.includes(word))) return
      const rows = result.get(op.tag) ?? []
      rows.push(i)
      result.set(op.tag, rows)
    })
    return result
  }, [doc, search])
  const indices = [...groups.values()].flat()
  // Keep all matching operations selected across pages. Render only a small
  // slice of potentially thousands of Base UI controls at once.
  const limit = 60
  const visible = new Set(indices.slice(offset, offset + limit))
  const chosen = doc?.operations.filter((_, i) => selected.has(i)) ?? []
  const incomplete = chosen.filter((op) => op.pending).length
  const missingBase = chosen.some((op) => {
    const raw = (base ?? (op.baseURL || doc?.baseURL || '')).trim()
    if (!URL.canParse(raw) || !/^https?:\/\//i.test(raw) || /[?#{}\\\s]/.test(raw)) return true
    const u = new URL(raw)
    return !!(u.username || u.password || u.port === '0')
  })
  async function preview() {
    if (!desktop || pending) return
    setPending(true)
    setError('')
    try {
      if (
        (source === 'file' && file && file.size > 8 * 1024 * 1024) ||
        (source === 'json' && new TextEncoder().encode(raw).length > 8 * 1024 * 1024)
      )
        throw Error('接口文档不能超过 8 MB')
      const json = source === 'file' ? await file?.text() : source === 'json' ? raw : ''
      const data = await Workbench.previewAPIDocument(source === 'url' ? url.trim() : '', json || '')
      setSync(false)
      setDoc(data)
      setBase(undefined)
      setSearch('')
      setOffset(0)
      setSelected(new Set(data.operations.flatMap((op, i) => (op.issue ? [] : [i]))))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  async function save() {
    if (!doc || pending || !chosen.length || missingBase) return
    setPending(true)
    setError('')
    try {
      const result = await Workbench.importAPICases({
        catalog: {
          name: doc.title || '未命名文档',
          projectID: project,
          routes: doc.operations
            .filter((op) => !op.issue)
            .map((op) => ({
              method: op.request.method,
              url: (base ?? (op.baseURL || doc.baseURL)).trim().replace(/\/+$/, '') + op.path,
            })),
        },
        updateContracts: sync,
        projectID: project,
        baseURL: base ?? doc.baseURL,
        operations: base === undefined ? chosen : chosen.map((op) => ({ ...op, baseURL: '' })),
      })
      await onImport(result, project)
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  function selectRows(rows: number[], label: string) {
    const available = rows.filter((i) => !doc?.operations[i]?.issue)
    const count = available.filter((i) => selected.has(i)).length
    return (
      <Checkbox
        aria-label={label}
        disabled={pending || !available.length}
        checked={count > 0 && count === available.length}
        indeterminate={count > 0 && count < available.length}
        onCheckedChange={(v) => {
          const next = new Set(selected)
          for (const i of available) {
            if (v) next.add(i)
            else next.delete(i)
          }
          setSelected(next)
        }}
      />
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close()
      }}
    >
      <DialogContent className="preset-dialog api-import" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{doc ? '选择要导入的接口' : '导入接口'}</DialogTitle>
          <DialogDescription>
            {doc
              ? doc.version + ' · ' + (doc.title || '接口文档') + ' · 共 ' + doc.operations.length + ' 个接口'
              : '支持 OpenAPI 3.0、3.1、3.2 常用字段及 Swagger 2.0，JSON 文档最大 8 MB。导入不会执行业务请求。'}
          </DialogDescription>
        </DialogHeader>
        {!doc ? (
          <>
            <Segment
              label="文档来源"
              options={sources}
              value={source}
              disabled={pending}
              onChange={(v) => {
                setSource(v)
                setError('')
              }}
            />
            {source === 'url' && (
              <label className="preset-field">
                JSON 文档地址
                <Input
                  aria-label="JSON 文档地址"
                  type="url"
                  placeholder="https://example.com/v3/api-docs"
                  spellCheck={false}
                  value={url}
                  onChange={(e) => setURL(e.target.value)}
                  disabled={pending}
                />
                <span className="api-note">
                  请填写直接返回规范的完整地址，如 /v2/api-docs 或 /swagger.json。暂不解析 Swagger UI 网页。
                </span>
              </label>
            )}
            {source === 'file' && (
              <label className="preset-field">
                选择 JSON 文件
                <Input
                  aria-label="选择 JSON 文件"
                  type="file"
                  accept="application/json,.json"
                  disabled={pending}
                  onChange={(e) => setFile(e.target.files?.[0])}
                />
                {file && <span className="api-note">已选文件 · {file.name}</span>}
              </label>
            )}
            {source === 'json' && (
              <Suspense fallback={<Spinner />}>
                <ScriptEditor jsonLabel="接口文档 JSON" value={raw} readOnly={pending} onChange={setRaw} />
              </Suspense>
            )}
            {!desktop && <p className="api-warning">文档由本机 Go 服务解析，请在桌面端导入。</p>}
          </>
        ) : (
          <>
            <div className="api-import-fields">
              <label className="preset-field">
                所属项目组
                <Picker
                  label="导入到项目组"
                  value={project || 'root'}
                  options={options}
                  onChange={(v) => setProject(v === 'root' ? '' : v)}
                  disabled={pending}
                />
              </label>
              <label className="preset-field">
                基础地址
                <Input
                  spellCheck={false}
                  placeholder="https://api.example.com"
                  aria-label="基础地址"
                  value={base ?? doc.baseURL}
                  onChange={(e) => setBase(e.target.value)}
                  disabled={pending}
                />
              </label>
            </div>
            <p className="api-note">
              按首个标签创建子组，默认跳过同组、同方法、同地址的已有用例。
              {base === undefined
                ? chosen.some((op) => op.baseURL)
                  ? '部分接口使用单独的基础地址。'
                  : ''
                : '已统一覆盖所有选中接口的基础地址。'}
              {base !== undefined && (
                <Button variant="link" size="xs" disabled={pending} onClick={() => setBase(undefined)}>
                  恢复文档地址
                </Button>
              )}
            </p>
            {diff && (
              <div className="api-fields">
                <label className="api-caption">
                  <Checkbox disabled={pending} checked={sync} onCheckedChange={(value) => setSync(!!value)} />{' '}
                  同步选中接口的契约和参数约束
                </label>
                <p>
                  文档 {diff.rows.length} 项 · 有用例 {diff.rows.filter((x) => x.id).length} · 有业务断言{' '}
                  {diff.rows.filter((x) => x.asserted).length}
                  。保留手工输入、文件授权、认证和断言。匹配多条用例或请求体不兼容时跳过同步。
                </p>
                {diff.removed.length > 0 && (
                  <details>
                    <summary>同名文档中未匹配的用例 {diff.removed.length} 项</summary>
                    <p>请核对地址、分组或接口是否已删除。</p>
                    {diff.removed.map((c) => (
                      <p key={c.id}>
                        {c.api?.method} {c.name}
                      </p>
                    ))}
                  </details>
                )}
              </div>
            )}
            <div className="api-import-filter">
              <label>{selectRows(indices, '选择全部匹配接口')}全选匹配项</label>
              <Input
                type="search"
                value={search}
                aria-label="筛选接口"
                placeholder="按标签、方法、路径或名称筛选"
                onChange={(e) => {
                  setSearch(e.target.value)
                  setOffset(0)
                }}
              />
            </div>
            <div className="api-import-list" key={offset}>
              {[...groups].map(([tag, rows]) =>
                !rows.some((i) => visible.has(i)) ? null : (
                  <section key={tag}>
                    <label>
                      {selectRows(rows, '选择分组 ' + (tag || '无标签'))}
                      <strong>{tag || '无标签'}</strong>
                      <small>{rows.length}</small>
                    </label>
                    {rows
                      .filter((i) => visible.has(i))
                      .map((i) => {
                        const op = doc.operations[i]!
                        return (
                          <label key={i} className="api-operation">
                            {selectRows([i], op.request.method + ' ' + op.path)}
                            <b className="api-method" data-method={op.request.method}>
                              {op.request.method}
                            </b>
                            <code>{op.path}</code>
                            <span className="api-operation-name">{op.name}</span>
                            <small>
                              {diff?.rows[i]?.tag}
                              {op.request.contract ? ' · 响应校验' : ''}
                            </small>
                            {op.contractIssue && <small className="api-required">未附加契约 · {op.contractIssue}</small>}
                            {base === undefined && op.baseURL && <small>单独地址 · {op.baseURL}</small>}
                            {(op.pending || op.issue) && (
                              <small className={op.issue ? 'console-negative' : 'api-required'}>
                                {op.issue ? '无法导入 · ' + op.issue : '待补充 · ' + op.pending}
                              </small>
                            )}
                          </label>
                        )
                      })}
                  </section>
                ),
              )}
              {!indices.length && <p className="api-note">没有匹配的接口</p>}
            </div>
            <Pagination label="接口" page={{ offset, total: indices.length, limit }} paginate={setOffset} />
            <p className="api-note">
              已选 {chosen.length} 个，含待补充 {incomplete} 个。
              {missingBase ? '请补充完整基础地址。' : '请在运行前核对参数、认证和断言。'}
            </p>
          </>
        )}
        {error && <Message onClose={() => setError('')}>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          {doc ? (
            <>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setDoc(undefined)
                  setError('')
                }}
              >
                上一步
              </Button>
              <Button disabled={!chosen.length || pending || missingBase} onClick={() => void save()}>
                {pending ? <Spinner /> : <Import />}导入选中的 {chosen.length} 个接口
              </Button>
            </>
          ) : (
            <Button
              onClick={() => void preview()}
              disabled={!desktop || pending || !(source === 'url' ? url.trim() : source === 'json' ? raw.trim() : file)}
            >
              {pending ? <Spinner /> : <FileJson />}解析并预览
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
