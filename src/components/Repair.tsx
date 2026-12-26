import '@/styles/regression.css'
import '@/styles/agent.css'
import { errorText } from '@/desktop'
import { failedStep } from '@/lib/evidence'
import { Workbench, type RepairSuggestion, type Run } from '@/mygo'
import { FilePenLine } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Shot } from './ReportViewer'
import { Message } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'

function source(p: RepairSuggestion) {
  const c = p.case
  return c.mode === 'ai' ? c.steps : c.mode === 'yaml' ? c.yaml : p.browser === 'ego' ? c.egoScript : c.script
}
export function Repair({
  run,
  index,
  close,
  onDraft,
}: {
  run: Run
  index: number
  close: () => void
  onDraft: (id: string) => void
}) {
  const c = run.cases[index]!
  const failure = failedStep(c)
  const [info, setInfo] = useState<RepairSuggestion>()
  const [body, setBody] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let stale = false
    void Workbench.suggestRepair(run.id, c.id)
      .then((p) => {
        if (!stale) {
          setInfo(p)
          setBody(p.earlier ?? source(p))
        }
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [run.id, c.id])
  async function submit() {
    if (!info || pending) return
    setPending(true)
    setError('')
    try {
      const d = await Workbench.repairDraft(run.id, c.id, info.baseVersion, body)
      onDraft(d.id)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close()
      }}
    >
      <DialogContent className="preset-dialog repair-dialog" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>修复建议 · {c.name}</DialogTitle>
          <DialogDescription>
            根据本地失败记录和历史版本整理。提交后进入「用例草稿」，审核前不会更新用例或执行测试。
          </DialogDescription>
        </DialogHeader>
        {!info && !error && <Spinner />}
        {info && (
          <>
            <div className="finding-failure">
              {failure && (
                <strong>
                  第 {failure.index} 步 · {failure.step.text}
                </strong>
              )}
              <p>{c.error}</p>
              <small>{info.advice}</small>
            </div>
            {c.screenshot && (
              <div className="repair-shot">
                <Shot runId={run.id} index={index} />
              </div>
            )}
            {info.changed && <Message>当前保存的内容和失败时的版本不同或原版本未知。请仔细核对。</Message>}
            {info.earlier && (
              <p className="console-hint">已载入最近通过的历史内容，可编辑后提交。请检查原有断言和业务规则是否仍然适用。</p>
            )}
            <label className="preset-field">
              {info.field} · 建议修改
              <Textarea className="asset-source" spellCheck={false} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            {info.earlier && (
              <div className="console-actions">
                <Button size="xs" variant="outline" onClick={() => setBody(source(info))}>
                  载入当前内容
                </Button>
                <Button size="xs" variant="outline" onClick={() => setBody(info.earlier!)}>
                  载入最近通过版本
                </Button>
              </div>
            )}
          </>
        )}
        {error && <Message>{error}</Message>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          <Button
            disabled={pending || !info || !body.trim() || body.trim() === source(info).trim()}
            onClick={() => void submit()}
          >
            {pending ? <Spinner /> : <FilePenLine />}提交审核
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
