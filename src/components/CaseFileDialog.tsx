import { errorText, exportCases, host, importCases } from '@/desktop'
import { newAPI } from '@/lib/api'
import { caseConflicts, caseFileLimit, encodeCaseFile, parseCaseFile, selectCaseBundle, type CaseFormat } from '@/lib/caseFiles'
import { credentialStore } from '@/lib/platform'
import { projectOptions, projectTree } from '@/lib/projects'
import type { CaseBundle, TestCase } from '@/mygo'
import '@/styles/agent.css'
import '@/styles/case-file.css'
import '@/styles/regression.css'
import { Download, FileInput, FileSpreadsheet, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Pagination } from './Pagination'
import { Message, Picker, Segment } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Field, FieldGroup, FieldLabel } from './ui/field'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

interface Props {
  action: 'import' | 'export'
  apiOnly: boolean
  source: CaseBundle
  checked: string[]
  currentID: string
  dirty: boolean
  close: () => void
  onImported: (firstID: string, message: string) => Promise<void>
  onNotice: (message: string) => void
}
const modes: Record<string, string> = { ai: 'AI 操作', script: '浏览器脚本', yaml: 'YAML', api: '接口测试' }
const formats = [
  { value: 'json', label: 'JSON' },
  { value: 'csv', label: 'CSV' },
  { value: 'git', label: 'Git JSON' },
]
const webTemplate: TestCase = {
  id: 'example',
  name: '查看首页',
  url: 'https://example.com/',
  mode: 'ai',
  steps: '查看页面标题',
  expected: '标题包含 Example Domain',
  script: '',
  egoScript: '',
  yaml: '',
}
const apiTemplate: TestCase = {
  ...webTemplate,
  mode: 'api',
  name: '检查首页响应',
  steps: '',
  expected: '',
  api: newAPI(),
}

function CasePreview({
  bundle,
  selection,
  conflicts,
  setSelection,
  disabled,
}: {
  bundle: CaseBundle
  selection?: Set<string>
  conflicts?: Map<string, string>
  setSelection: (ids: Set<string>) => void
  disabled: boolean
}) {
  const [offset, setOffset] = useState(0)
  const [query, setQuery] = useState('')
  const limit = 30
  const total = bundle.cases.length
  const paths = useMemo(() => new Map(projectOptions(bundle.projects).map((p) => [p.value, p.label])), [bundle.projects])
  const filter = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (!filter) return bundle.cases
    const terms = filter.split(/\s+/)
    return bundle.cases.filter((c) => {
      const path = paths.get(c.projectID || '') || '未分组'
      const text = [c.name, path, c.url, c.api?.method, modes[c.mode]].join(' ').toLowerCase()
      return terms.every((term) => text.includes(term))
    })
  }, [bundle.cases, paths, filter])
  const count = selection ? matches.filter((c) => selection.has(c.id)).length : 0
  return (
    <section className="case-file-preview" aria-label="用例预览">
      {selection && conflicts && conflicts.size > 0 && (
        <div className="console-heading">
          <span>与已有用例重复 {conflicts.size} 条，选中后将新增副本。</span>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || ![...selection].some((id) => conflicts.has(id))}
            onClick={() => setSelection(new Set([...selection].filter((id) => !conflicts.has(id))))}
          >
            跳过重复项
          </Button>
        </div>
      )}
      {selection && total > limit && (
        <div className="flex items-center gap-2 px-2.5 py-2">
          <Input
            type="search"
            aria-label="筛选导入用例"
            placeholder={bundle.cases.some((c) => c.mode === 'api') ? '按名称、分组、网址或方法筛选' : '按名称、分组或网址筛选'}
            value={query}
            disabled={disabled}
            onChange={(e) => {
              setQuery(e.target.value)
              setOffset(0)
            }}
          />
          <Button size="xs" variant="ghost" disabled={disabled || !selection.size} onClick={() => setSelection(new Set())}>
            清空已选
          </Button>
        </div>
      )}
      {selection && (
        <div className="console-heading">
          <label className="console-actions">
            <Checkbox
              aria-label={filter ? '全选匹配用例' : '全选导入用例'}
              disabled={disabled || !matches.length}
              checked={count > 0 && count === matches.length}
              indeterminate={count > 0 && count < matches.length}
              onCheckedChange={(checked) => {
                const ids = new Set(selection)
                for (const c of matches) {
                  if (checked) ids.add(c.id)
                  else ids.delete(c.id)
                }
                setSelection(ids)
              }}
            />
            {filter ? '全选匹配项 (' + matches.length + ')' : '全选'}
          </label>
          <span aria-live="polite">
            已选 {selection.size} / {total} 条{selection.size > count && ' · 隐藏 ' + (selection.size - count)}
          </span>
        </div>
      )}
      <div className="case-file-rows" key={offset + ':' + filter}>
        {!matches.length && <p className="console-hint p-3">没有匹配的用例</p>}
        {matches.slice(offset, offset + limit).map((c) => {
          const description = (paths.get(c.projectID || '') || '未分组') + ' · ' + host(c.url)
          const Row = selection ? 'label' : 'div'
          return (
            <Row key={c.id} className="case-file-row">
              {selection && (
                <Checkbox
                  aria-label={'导入 ' + c.name}
                  disabled={disabled}
                  checked={selection.has(c.id)}
                  onCheckedChange={(checked) => {
                    const ids = new Set(selection)
                    if (checked) ids.add(c.id)
                    else ids.delete(c.id)
                    setSelection(ids)
                  }}
                />
              )}
              <span className="min-w-0 flex-1">
                <strong className="block truncate" title={c.name}>
                  {c.name}
                </strong>
                {conflicts?.has(c.id) && <span className="change-warning block">{conflicts.get(c.id)}</span>}
                <small className="block truncate" title={description}>
                  {description}
                </small>
              </span>
              <span>{c.api?.method || modes[c.mode]}</span>
            </Row>
          )
        })}
      </div>
      <Pagination page={{ offset, limit, total: matches.length }} label="用例预览" paginate={setOffset} />
    </section>
  )
}

export default function CaseFileDialog({
  action,
  apiOnly,
  source,
  checked,
  currentID,
  dirty,
  close,
  onImported,
  onNotice,
}: Props) {
  const importing = action === 'import'
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [file, setFile] = useState<{ name: string; bundle: CaseBundle }>()
  const [selected, setSelected] = useState(new Set<string>())
  const [destination, setDestination] = useState('new')
  const [format, setFormat] = useState<CaseFormat>('json')
  const [scope, setScope] = useState(checked.length ? 'checked' : currentID ? 'current' : 'all')
  const scopes = [
    ...(currentID ? [{ value: 'current', label: '当前用例' }] : []),
    ...(checked.length ? [{ value: 'checked', label: '已勾选' }] : []),
    { value: 'all', label: '全部用例' },
  ]
  const preview = useMemo(() => {
    if (importing) return file?.bundle
    const byID = new Map(source.cases.map((c) => [c.id, c]))
    const chosen = new Set(checked)
    const ids =
      scope === 'current'
        ? [currentID]
        : projectTree(source.projects, source.cases).ids.filter((id) => scope === 'all' || chosen.has(id))
    return { ...source, cases: ids.flatMap((id) => byID.get(id) ?? []) }
  }, [source, scope, currentID, checked, importing, file])
  const conflicts = useMemo(
    () =>
      caseConflicts(
        source.cases,
        file?.bundle.cases ?? [],
        destination === 'new' ? null : destination === 'root' ? '' : destination,
      ),
    [source.cases, file, destination],
  )
  const count = importing ? selected.size : (preview?.cases.length ?? 0)
  const busy = !!pending

  async function perform(label: string, work: () => Promise<void>) {
    if (busy) return
    setPending(label)
    setError('')
    try {
      await work()
    } catch (e) {
      const message = errorText(e)
      setError(!apiOnly && message.includes('接口') ? '请使用有效的端到端用例文件' : message)
    } finally {
      setPending('')
    }
  }
  async function read(f: File) {
    setFile(undefined)
    setSelected(new Set())
    if (!/\.(csv|json)$/i.test(f.name)) throw Error('请选择 .json 或 .csv 文件')
    if (f.size > caseFileLimit) throw Error('用例文件不能超过 32 MB，请分批导入')
    const bytes = await f.arrayBuffer()
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw Error('请将文件保存为 UTF-8 编码后重试')
    }
    const parsed = parseCaseFile(text, /\.csv$/i.test(f.name) ? 'csv' : 'json')
    const rows = apiOnly ? parsed.cases : parsed.cases.filter((c) => c.mode !== 'api')
    if (!rows.length) throw Error('文件中没有端到端用例')
    const bundle = selectCaseBundle(parsed, rows)
    setFile({ name: f.name, bundle })
    setSelected(new Set(bundle.cases.map((c) => c.id)))
  }
  async function save() {
    if (!preview || !count) return
    if (importing) {
      const bundle = selectCaseBundle(
        preview,
        preview.cases.filter((c) => selected.has(c.id)),
      )
      const firstID = await importCases(bundle, destination === 'new' ? null : destination === 'root' ? '' : destination)
      const apiCount = bundle.cases.filter((c) => c.mode === 'api').length
      const split = apiCount && apiCount !== count ? ' · 网页 ' + (count - apiCount) + ' 条，接口 ' + apiCount + ' 条' : ''
      close()
      await onImported(firstID, '已导入 ' + count + ' 条用例' + split)
    } else {
      const content = encodeCaseFile(preview, format)
      if (await exportCases(format, content)) {
        onNotice('已导出 ' + count + ' 条用例 · ' + (format === 'git' ? 'Git JSON' : format.toUpperCase()))
        close()
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent className="preset-dialog case-file-dialog" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{importing ? '导入测试用例' : '导出测试用例'}</DialogTitle>
          <DialogDescription>
            {importing
              ? '选择 UTF-8 编码的 JSON 或 CSV 文件，最大 32 MB。' +
                (apiOnly ? '导入会创建副本，保留现有用例。' : '仅导入端到端用例，保留现有用例。')
              : apiOnly
                ? `导出当前列表中已保存的接口用例、项目层级、请求配置和断言。不会导出${credentialStore}中的密钥。`
                : '导出当前列表中已保存的网页用例、项目层级、测试数据和引用的公共步骤。不会导出网站账号绑定。'}
          </DialogDescription>
        </DialogHeader>
        {importing ? (
          <>
            <input
              ref={input}
              type="file"
              aria-label="选择用例文件"
              hidden
              accept=".csv,.json,text/csv,application/json"
              disabled={busy}
              onChange={(event) => {
                const f = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (f) void perform('read', () => read(f))
              }}
            />
            <div className="console-heading">
              <Button disabled={busy} variant="outline" onClick={() => input.current?.click()}>
                {pending === 'read' ? <Spinner data-icon="inline-start" /> : <FileInput data-icon="inline-start" />}
                {file ? '更换文件' : '选择文件'}
              </Button>
              {file ? (
                <span className="min-w-0 flex-1 truncate" title={file.name}>
                  {file.name}
                </span>
              ) : (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void perform('template', async () => {
                      const content = encodeCaseFile(
                        { projects: [], cases: [apiOnly ? apiTemplate : webTemplate], sharedSteps: [] },
                        'csv',
                      )
                      if (await exportCases(apiOnly ? 'api-template' : 'csv-template', content)) onNotice('已导出 CSV 模板')
                    })
                  }
                >
                  <FileSpreadsheet data-icon="inline-start" />
                  下载 CSV 模板
                </Button>
              )}
            </div>
            {file ? (
              <FieldGroup>
                <Field>
                  <FieldLabel>导入位置</FieldLabel>
                  <Picker
                    label="导入位置"
                    options={[
                      { value: 'new', label: '新建「导入用例」组，保留原分组' },
                      { value: 'root', label: '未分组' },
                      ...projectOptions(source.projects),
                    ]}
                    value={destination}
                    onChange={setDestination}
                    disabled={busy}
                  />
                  {destination !== 'new' && (
                    <p className="console-hint">所选用例直接放入目标组，沿用该组的权限{apiOnly ? '和接口认证配置' : ''}。</p>
                  )}
                </Field>
              </FieldGroup>
            ) : apiOnly ? (
              <p className="console-hint">
                接口用例的「执行模式」填 api，「接口配置」按模板填写 JSON。导入接口文档请使用「导入接口」。
              </p>
            ) : (
              <p className="console-hint">从表格导入 AI 用例时，请填写「用例名称」「目标网址」「操作步骤」和「预期结果」四列。</p>
            )}
          </>
        ) : (
          <>
            {!!preview?.cases.some((c) => c.datasetID) && (
              <p className="console-hint">
                {format !== 'csv' ? 'JSON 会保留共享数据集。导入时将创建独立副本。' : 'CSV 会在每条用例中保留独立的数据快照。'}
              </p>
            )}
            <FieldGroup className="case-export-fields">
              <Field>
                <FieldLabel>导出范围</FieldLabel>
                <Segment
                  label="导出范围"
                  options={scopes}
                  value={scope}
                  onChange={(v) => {
                    setScope(v)
                    setError('')
                  }}
                  disabled={busy}
                />
              </Field>
              <Field>
                <FieldLabel>文件格式</FieldLabel>
                <Segment
                  label="文件格式"
                  options={formats}
                  value={format}
                  onChange={(v) => {
                    setFormat(v === 'csv' || v === 'git' ? v : 'json')
                    setError('')
                  }}
                  disabled={busy}
                />
              </Field>
            </FieldGroup>
            {format === 'git' && (
              <p className="console-hint">按稳定标识排序，脚本按行保存，共享数据只写一份。适合放入 Git 审阅，支持重新导入。</p>
            )}
            {dirty && <p className="change-warning">当前编辑尚未保存。导出只包含已保存的版本。</p>}
          </>
        )}
        {preview && (
          <>
            <CasePreview
              key={scope}
              bundle={preview}
              {...(importing ? { selection: selected, conflicts } : {})}
              setSelection={setSelected}
              disabled={busy}
            />
            <p className="console-hint">
              {importing
                ? (apiOnly ? '网页和接口用例分别显示在「端到端测试」和「接口测试」。' : '') +
                  '导入不会执行用例，运行前请核对脚本和目标网址。'
                : '文件以明文保存。分享前请检查脚本、' + (apiOnly ? '请求体和' : '') + '测试数据中的敏感信息。'}
            </p>
          </>
        )}
        {error && <Message onClose={() => setError('')}>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button disabled={busy || !count} onClick={() => void perform('save', save)}>
            {pending === 'save' ? (
              <Spinner data-icon="inline-start" />
            ) : importing ? (
              <Upload data-icon="inline-start" />
            ) : (
              <Download data-icon="inline-start" />
            )}
            {importing ? (preview ? '确认导入 ' + count + ' 条' : '确认导入') : '导出 ' + count + ' 条'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
