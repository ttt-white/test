import { dateText, errorText } from '@/desktop'
import { Workbench, type SourceDetails, type SourcePreview, type SourceSnippet, type SourceRef } from '@/mygo'
import { ChevronRight, CodeXml, FileSearch, RefreshCw, Sparkles } from 'lucide-react'
import { useId, useState } from 'react'
import { Message, Picker } from './shared'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { FieldLabel, FieldSet, FieldLegend } from './ui/field'
import { Spinner } from './ui/spinner'
import '@/styles/source-diagnosis.css'

function CodeLines({ snippet }: { snippet: SourceSnippet }) {
  return (
    <pre className="source-snippet" tabIndex={0} aria-label={'源码片段 ' + snippet.path}>
      {snippet.lines.map((line, i) => {
        const n = snippet.start + i
        return (
          <code key={n} data-highlight={n === snippet.line}>
            <span aria-hidden>{n}</span>
            {line || ' '}
          </code>
        )
      })}
    </pre>
  )
}

function SendSource({
  sourceRef,
  preview,
  close,
  done,
}: {
  sourceRef: SourceRef
  preview: SourcePreview
  close: () => void
  done: () => void
}) {
  const [selected, setSelected] = useState(() => preview.snippets.map((s) => s.number))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    if (busy || error || !selected.length) return
    setBusy(true)
    try {
      await Workbench.confirmSourceAI(sourceRef, preview.key, selected)
      done()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent className="source-code-dialog" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>AI 深入分析 · 发送预览</DialogTitle>
          <DialogDescription>
            将向下方供应商发送错误摘要和勾选的片段，可能产生模型费用。请先核对业务信息和敏感内容。
          </DialogDescription>
        </DialogHeader>
        <div className="source-destination">
          <strong>{preview.model}</strong>
          <span>{preview.baseURL}</span>
        </div>
        <div className="source-preview-scroll">
          <strong>错误摘要</strong>
          <p>{preview.fact}</p>
          <FieldSet>
            <FieldLegend variant="label">
              发送片段 · 已选 {selected.length} / {preview.snippets.length}
            </FieldLegend>
            {preview.snippets.map((s) => (
              <div key={s.number}>
                <FieldLabel>
                  <Checkbox
                    checked={selected.includes(s.number)}
                    disabled={busy || !!error}
                    onCheckedChange={(checked) =>
                      setSelected(checked ? [...selected, s.number] : selected.filter((n) => n !== s.number))
                    }
                  />
                  <span>
                    {s.number}. {s.alias} · {s.path}:{s.line}
                  </span>
                </FieldLabel>
                <CodeLines snippet={s} />
              </div>
            ))}
          </FieldSet>
        </div>
        {error && <Message>{error} 请关闭后重新预览。</Message>}
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={close}>
            {error ? '关闭' : '取消'}
          </Button>
          <Button size="sm" disabled={!selected.length || busy || !!error} onClick={() => void confirm()}>
            {busy ? <Spinner /> : <Sparkles data-icon="inline-start" />}
            {busy ? '分析中…' : '确认发送并分析'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type PanelProps = { runID: string; caseID: string; details: SourceDetails }
export default function SourceDiagnosis({ runID, caseID, details }: PanelProps) {
  const section = useId()
  const [expanded, setExpanded] = useState(false)
  const [selection, setSelection] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [snippet, setSnippet] = useState<SourceSnippet>()
  const [preview, setPreview] = useState<{ payload: SourcePreview; ref: SourceRef }>()
  const latest = details.records.at(-1)
  const current = details.records.find((row) => row.id === selection) ?? latest
  const ref = { runID, caseID, recordID: current?.id ?? '' }
  const waiting = !!details.running || busy
  const summary = details.running
    ? '正在本机检索…'
    : !current
      ? details.available
        ? '可手动排查'
        : '暂不可用'
      : current.ai
        ? '已有 AI 结论'
        : current.hits.length
          ? current.hits.length + ' 处关联'
          : '未定位'
  async function perform(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="source-review" aria-label="源码排查">
      <button
        type="button"
        className="source-disclosure"
        aria-controls={section}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {waiting ? <Spinner /> : <FileSearch aria-hidden />}
        <strong>源码排查</strong>
        <span aria-live="polite">{summary}</span>
        <ChevronRight aria-hidden />
      </button>
      {expanded && (
        <div className="source-body" id={section}>
          {details.message && <Message>{details.message}</Message>}
          {details.records.length > 1 && (
            <Picker
              label="排查记录"
              value={current?.id ?? ''}
              disabled={busy}
              onChange={(id) => {
                setError('')
                setSelection(id === latest?.id ? '' : id)
              }}
              options={details.records
                .map((d, i) => ({
                  value: d.id,
                  label: [
                    i + 1 + ' · ' + dateText(d.at),
                    d.manual ? '手动补查' : '自动排查',
                    d.ai && 'AI · ' + dateText(d.ai.at),
                    d === latest && '最新',
                  ]
                    .filter(Boolean)
                    .join(' · '),
                }))
                .reverse()}
            />
          )}
          {current && (
            <>
              <div className="source-caption">
                {current.manual ? '按当前源码补查' : '自动排查'} · {dateText(current.at)}
              </div>
              <div>
                <strong>运行事实</strong>
                <p>{current.fact}</p>
              </div>
              <div>
                <strong>关联依据</strong>
                <p>{current.summary}</p>
              </div>
              {current.versions.map((v) => (
                <div className="source-caption" key={v.alias} title={v.commit}>
                  {[v.alias, v.kind, v.state, v.commit?.slice(0, 10), v.worktree].filter(Boolean).join(' · ')}
                </div>
              ))}
              {!!current.hits.length && (
                <>
                  <div className="source-hits">
                    {current.hits.map((hit, i) => (
                      <div key={hit.folderID + hit.path} className="source-hit">
                        <div className="source-hit-name">
                          <strong>
                            {i + 1}. {hit.alias}
                          </strong>
                          <Badge variant="secondary">关联度{hit.strength}</Badge>
                        </div>
                        <code>
                          {hit.path}:{hit.line}
                        </code>
                        <div className="source-caption">{[hit.symbol, hit.reason].filter(Boolean).join(' · ')}</div>
                        {details.available && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void perform(async () => setSnippet(await Workbench.sourceContext(ref, i + 1)))}
                          >
                            <CodeXml data-icon="inline-start" />
                            查看关联源码
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                  <p className="source-caption">本机代码可能与部署版本不同，请结合日志核实原因。</p>
                </>
              )}
              <div>
                <strong>排查建议</strong>
                <p>{current.advice}</p>
              </div>
              {current.ai && (
                <div className="source-conclusion">
                  <div className="source-hit-name">
                    <strong>AI 分析结论</strong>
                    <Badge variant="outline">待验证</Badge>
                  </div>
                  <span className="source-caption">
                    {current.ai.model} · {dateText(current.ai.at)}
                  </span>
                  <p>{current.ai.overview}</p>
                  <p>
                    <strong>可能根因</strong> {current.ai.cause}
                  </p>
                  <p>
                    <strong>源码依据</strong>{' '}
                    {current.ai.references.map((n) => {
                      const hit = current.hits[n - 1]
                      return (
                        hit && (
                          <span key={n} className="block">
                            [{n}] {hit.alias} · {hit.path}:{hit.line}
                          </span>
                        )
                      )
                    })}
                  </p>
                  <p>
                    <strong>修复建议</strong> {current.ai.fix}
                  </p>
                  <p>
                    <strong>验证方法</strong> {current.ai.verify}
                  </p>
                </div>
              )}
            </>
          )}
          {!details.available && !details.message && <p className="source-caption">原项目组已停用或解除关联，保留历史结论。</p>}
          {!current && !details.running && details.available && <p>使用原项目组当前关联的本机源码，不改变测试结果。</p>}
          {error && <Message>{error}</Message>}
          {details.available && (
            <div className="source-actions">
              <Button
                variant="outline"
                size="xs"
                disabled={waiting}
                onClick={() =>
                  void perform(async () => {
                    await Workbench.analyzeSource(runID, caseID)
                    setSelection('')
                  })
                }
              >
                <RefreshCw data-icon="inline-start" />
                按当前源码重新排查
              </Button>
              {!!current?.hits.length && (
                <Button
                  size="xs"
                  disabled={waiting}
                  onClick={() => void perform(async () => setPreview({ payload: await Workbench.previewSourceAI(ref), ref }))}
                >
                  <Sparkles data-icon="inline-start" />
                  AI 深入分析
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {snippet && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSnippet(undefined)
          }}
        >
          <DialogContent className="source-code-dialog">
            <DialogHeader>
              <DialogTitle>查看关联源码</DialogTitle>
              <DialogDescription>
                {snippet.alias} · {snippet.path}:{snippet.line} · 本机只读
              </DialogDescription>
            </DialogHeader>
            <CodeLines snippet={snippet} />
            <DialogFooter>
              <Button size="sm" variant="outline" onClick={() => setSnippet(undefined)}>
                关闭源码
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {preview && (
        <SendSource
          sourceRef={preview.ref}
          preview={preview.payload}
          close={() => setPreview(undefined)}
          done={() => {
            setPreview(undefined)
          }}
        />
      )}
    </section>
  )
}
