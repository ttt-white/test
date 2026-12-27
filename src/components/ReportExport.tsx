import { errorText } from '@/desktop'
import { Workbench, type Run } from '@/mygo'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { Message, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Field, FieldLabel } from './ui/field'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Spinner } from './ui/spinner'
const formats = [
  { value: 'summary', label: '脱敏测试摘要 · JSON' },
  { value: 'html', label: '独立测试报告 · HTML' },
  { value: 'junit', label: 'JUnit · XML' },
]
export function ReportExport({ run }: { run: Run }) {
  const [include, setInclude] = useState(false)
  const hasSource = run.cases.some((c) => c.sourceDetails?.records.length)
  const [format, setFormat] = useState('summary')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    setBusy(true)
    setError('')
    try {
      if (await Workbench.exportReport(run.id, format === 'html' && hasSource && include ? 'html-source' : format)) setOpen(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setError('')
          setInclude(false)
          setOpen(true)
        }}
      >
        <Download />
        导出报告
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>导出报告</DialogTitle>
            <DialogDescription>保存到本机文件，不包含截图、录屏或回放。</DialogDescription>
          </DialogHeader>
          <Picker label="报告格式" value={format} options={formats} onChange={setFormat} disabled={busy} />
          {format === 'html' && hasSource && (
            <Field>
              <FieldLabel>
                <Checkbox checked={include} onCheckedChange={setInclude} disabled={busy} />
                附带源码排查结论
              </FieldLabel>
              <p className="console-hint">
                包含各失败项的最新结论、目录别名、相对路径和行号。不会附带源码片段、本机绝对路径及 Git 版本。
              </p>
            </Field>
          )}
          {format === 'summary' ? (
            <p className="console-hint">仅包含数量、状态、批次耗时与失败分类。不会导出用例名、站点、步骤、标识或错误正文。</p>
          ) : (
            <p className="console-hint">
              导出的用例名与失败信息可能包含业务数据。HTML 还会包含入口站点和步骤。分享前请核对内容。
            </p>
          )}
          {error && <Message>{error}</Message>}
          <DialogFooter>
            <Button disabled={busy} variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => void save()}>
              {busy ? <Spinner /> : <Download />}选择保存位置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
