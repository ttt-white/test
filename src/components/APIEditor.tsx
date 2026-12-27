import { desktop, errorText, previewMessage } from '@/desktop'
import { apiMethods, apiPending, apiPreviewURL, apiSaveIssue, apiWrite, formatJSON, syncPaths } from '@/lib/api'
import { responseSuggestions } from '@/lib/apiSuggestions'
import { rowCount } from '@/lib/data'
import {
  Workbench,
  type APIAssertion,
  type APIDebugInput,
  type APIFlowLink,
  type APIRequest,
  type APIResponse,
  type APITarget,
  type SiteEnvironment,
  type TestCase,
} from '@/mygo'
import '@/styles/agent.css'
import '@/styles/api.css'
import '@/styles/regression.css'
import { Globe, Send, Square, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { APIAssertions, APIAuth, APIBody, APIExtractions, APIParameters } from './APIFields'
import { APIResult } from './APIResult'
import { IconButton, Message, Picker, Segment, Status } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const panels = [
  { value: 'params', label: '请求参数' },
  { value: 'headers', label: '请求头' },
  { value: 'auth', label: '认证' },
  { value: 'body', label: '请求体' },
  { value: 'assertions', label: '断言' },
]
const responsePanels = [
  { value: 'body', label: '响应正文' },
  { value: 'headers', label: '响应头' },
  { value: 'checks', label: '断言结果' },
]
const methods = apiMethods.map((value) => ({ value, label: value }))
interface Props {
  flow?: APIFlowLink
  draft: TestCase
  request: APIRequest
  edit: (next: TestCase) => void
  environments: SiteEnvironment[]
  environment: string
  setEnvironment: (id: string) => void
  busy: boolean
}
interface Review {
  input: APIDebugInput
  target: APITarget
}

export default function APIEditor({ flow, draft, request, edit, environments, environment, setEnvironment, busy }: Props) {
  const fixedTarget = !!flow
  const [selectedRow, setSelectedRow] = useState(1)
  const rows = useMemo(() => rowCount(draft.data), [draft.data])
  const debugRow = Math.min(rows, Math.max(1, selectedRow))
  const [panel, setPanel] = useState('params')
  const [review, setReview] = useState<Review>()
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ data: APIResponse; target: APITarget }>()
  const current = useRef('')
  useEffect(
    () => () => {
      if (current.current) void Workbench.cancelAPIRequest(current.current).catch(() => {})
    },
    [],
  )
  const url = draft.url.trim()
  const source = URL.canParse(url) && /^https?:\/\//i.test(url) ? new URL(url).origin : ''
  const env = environments.find((e) => e.id === environment)
  const origin = environment === 'original' ? source : (env?.mappings.find((m) => m.from === source)?.to ?? '')
  const targetURL = origin
    ? apiPreviewURL(
        url.replace(/^https?:\/\/[^/?#]+/i, () => origin),
        request,
      )
    : ''
  const issue =
    apiSaveIssue(draft) || apiPending(draft) || (source && !origin ? '此环境未映射当前站点，请补充映射或选择用例原址' : '')
  const update = (patch: Partial<APIRequest>) => edit({ ...draft, api: { ...request, ...patch } })
  const fields = { request, update }
  async function preview() {
    if (busy || !desktop || !url || issue || loading || sending) return
    setError('')
    setLoading(true)
    try {
      const input: APIDebugInput = {
        ...(flow ? { flow } : {}),
        case: draft,
        ...(request.dataDriven ? { dataRow: debugRow } : {}),
        id: crypto.randomUUID(),
        environmentID: environment,
        previewKey: '',
      }
      const target = await Workbench.previewAPIRequest(input)
      setReview({ target, input: { ...input, previewKey: target.previewKey } })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoading(false)
    }
  }
  async function send({ input, target }: Review) {
    if (busy) return
    current.current = input.id
    setReview(undefined)
    setSending(true)
    setError('')
    setResult(undefined)
    try {
      const data = await Workbench.sendAPIRequest(input)
      setResult({ data, target })
    } catch (e) {
      setError(errorText(e))
    } finally {
      current.current = ''
      setSending(false)
    }
  }
  return (
    <div className="api-editor">
      <div className="api-request-line">
        <Picker
          disabled={!!fixedTarget}
          label="请求方法"
          options={methods}
          value={request.method}
          onChange={(method) => update({ method })}
        />
        <Input
          id="case-url"
          readOnly={!!fixedTarget}
          aria-label="请求地址"
          placeholder="https://api.example.com/orders/{id}"
          spellCheck={false}
          value={draft.url}
          onChange={(e) => edit({ ...draft, url: e.target.value, api: syncPaths(request, e.target.value) })}
        />
        {sending ? (
          <Button
            size="sm"
            variant="destructive"
            onClick={() => void Workbench.cancelAPIRequest(current.current).catch((e) => setError(errorText(e)))}
          >
            <Square />
            取消请求
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => void preview()}
            disabled={busy || loading || !url || !!issue || !desktop}
            title={desktop ? '预览并调试当前内容，无需保存' : previewMessage}
          >
            {loading ? <Spinner /> : <Send />}发送请求
          </Button>
        )}
      </div>
      <div className="api-options">
        <Picker
          label="接口调试环境"
          icon={Globe}
          options={[{ value: 'original', label: '用例原址' }, ...environments.map((e) => ({ value: e.id, label: e.name }))]}
          value={environment}
          onChange={setEnvironment}
          disabled={sending}
        />
        <label>
          超时{' '}
          <Input
            aria-label="超时毫秒数"
            type="number"
            min={1}
            max={60000}
            value={request.timeoutMs || ''}
            onChange={(e) => update({ timeoutMs: Number(e.target.value) })}
          />{' '}
          ms
        </label>
        {request.dataDriven && (
          <label>
            调试数据行{' '}
            <Input
              aria-label="调试数据行"
              type="number"
              min={1}
              max={rows}
              value={debugRow}
              onChange={(event) => setSelectedRow(Math.trunc(Number(event.target.value)))}
            />{' '}
            / {rows}
          </label>
        )}
        {apiWrite(request.method) && <span className="api-warning">写入请求 · 可能修改数据</span>}
      </div>
      {request.dataDriven && (
        <p className="api-note">
          调试仅发送所选行，运行将执行 {rows} 行。参数或 JSON 值使用 <code>{'{{data.id}}'}</code>。
        </p>
      )}
      {targetURL && !request.dataDriven && targetURL !== url && !issue && (
        <code className="api-target">请求预览 · {targetURL}</code>
      )}
      <Segment
        label="接口请求设置"
        options={fixedTarget ? [...panels, { value: 'extract', label: '变量提取' }] : panels}
        value={panel}
        onChange={setPanel}
      />
      {(panel === 'params' || panel === 'headers') && (
        <APIParameters {...fields} fixedTarget={!!fixedTarget} headers={panel === 'headers'} />
      )}
      {panel === 'extract' && fixedTarget && <APIExtractions {...fields} />}
      {panel === 'body' && <APIBody {...fields} origin={origin} />}
      {panel === 'auth' && <APIAuth {...fields} origin={origin} projectID={draft.projectID || ''} />}
      {panel === 'assertions' && <APIAssertions {...fields} />}
      {issue && (
        <div className="api-warning" role="status">
          待补充 · {issue}
        </div>
      )}
      {error && <Message onClose={() => setError('')}>{error}</Message>}
      {!desktop && <p className="api-note">网页预览可编辑和保存接口用例。请在桌面端发送请求、导入文档和管理密钥。</p>}
      {sending && (
        <div className="api-caption" role="status">
          <Spinner />
          正在发送，取消不会撤销服务端已完成的操作
        </div>
      )}
      {result && (
        <ResponsePanel
          {...result}
          add={(check) => {
            update({ assertions: [...request.assertions, check] })
            setPanel('assertions')
          }}
          assertions={request.assertions}
          close={() => setResult(undefined)}
        />
      )}
      {review && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReview(undefined)
          }}
        >
          <DialogContent className="api-review">
            <DialogHeader>
              <DialogTitle>{review.target.write ? '确认发送写入请求？' : '确认调试请求'}</DialogTitle>
              <DialogDescription>使用当前编辑内容和目标站点的认证配置。调试结果仅在当前编辑器显示。</DialogDescription>
            </DialogHeader>
            <code className="api-target">
              {review.target.method} {review.target.url}
            </code>
            {review.input.case.api?.form
              ?.filter((p) => !p.disabled && p.upload)
              .map((p, i) => (
                <p key={i}>
                  发送文件 · {p.upload?.name} · {p.upload?.bytes} B
                </p>
              ))}
            {review.target.write && (
              <p className="api-warning">此请求可能修改或删除数据，发送后无法撤销。仅发送一次，不会自动重试。</p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setReview(undefined)}>
                取消
              </Button>
              <Button disabled={busy} variant={review.target.write ? 'destructive' : 'default'} onClick={() => void send(review)}>
                确认发送
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function ResponsePanel({
  data,
  target,
  close,
  add,
  assertions,
}: {
  add: (check: APIAssertion) => void
  assertions: APIAssertion[]
  data: APIResponse
  target: APITarget
  close: () => void
}) {
  const [panel, setPanel] = useState(data.error && data.checks.length ? 'checks' : 'body')
  const [selected, setSelected] = useState('')
  const options = useMemo(() => responseSuggestions(data.body), [data.body])
  const suggested = options.find((s) => s.path === selected) ?? options.find((s) => s.path !== '$') ?? options[0]
  const body = useMemo(() => (data.body.length > 256 * 1024 ? data.body : formatJSON(data.body)), [data.body])
  return (
    <section className="api-response" aria-label="响应结果">
      <div className="api-caption" role="status">
        <strong>响应结果</strong>
        <Status status={data.failureKind === '已停止' ? 'canceled' : data.error ? 'failed' : 'passed'} />
        <APIResult stats={data.stats} showURL={false} />
        <IconButton label="清除调试结果" icon={X} onClick={close} />
      </div>
      <code className="api-target">{target.url}</code>
      {data.error && (
        <p className="console-negative">
          {data.failureKind} · {data.error}
        </p>
      )}
      {suggested && (
        <div className="api-caption">
          <Picker
            label="选择响应字段"
            options={options.map((item) => ({ value: item.path, label: item.path + ' · ' + item.value }))}
            value={suggested.path}
            onChange={setSelected}
          />
          <Button
            size="xs"
            variant="outline"
            disabled={assertions.some(
              (c) => c.kind === 'type' && c.path === suggested.path && c.value === suggested.value && !c.disabled,
            )}
            onClick={() => add(suggested)}
          >
            添加类型断言
          </Button>
        </div>
      )}
      <Segment label="调试响应" value={panel} options={responsePanels} onChange={setPanel} />
      {panel === 'checks' ? (
        <div className="api-fields">
          {data.checks.map((check, i) => (
            <div className="api-caption" key={i}>
              <Status status={check.passed ? 'passed' : 'failed'} />
              <strong>{check.text}</strong>
              {check.error && <span className="console-negative">{check.error}</span>}
            </div>
          ))}
          {!data.checks.length && <p>未执行断言</p>}
        </div>
      ) : (
        <pre tabIndex={0}>{panel === 'body' ? body || '无响应正文' : data.headers || '无响应头'}</pre>
      )}
    </section>
  )
}
