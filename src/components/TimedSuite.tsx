import { errorText } from '@/desktop'
import { replanningLabel } from '@/lib/replanning'
import { Workbench, type TimedSuite, type RunPreview, type Suite, type Workspace } from '@/mygo'
import { CalendarClock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Message, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const options = [
  { value: 'daily', label: '每天' },
  { value: 'weekdays', label: '周一至周五' },
  { value: 'hourly', label: '每小时' },
]
interface Props {
  suite: Suite
  config: TimedSuite | undefined
  refresh: () => Promise<Workspace>
  onNotice: (text: string) => void
}
export function TimedRun({ suite, config, refresh, onNotice }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <CalendarClock />
        {config?.paused
          ? '定时已暂停'
          : config
            ? options.find((o) => o.value === config.frequency)?.label +
              (config.frequency === 'hourly' ? ' ' + config.at.slice(-2) + ' 分' : ' ' + config.at)
            : '定时运行'}
      </Button>
      {open && <TimedEditor suite={suite} config={config} refresh={refresh} onNotice={onNotice} close={() => setOpen(false)} />}
    </>
  )
}
function TimedEditor({ suite, config, refresh, onNotice, close }: Props & { close: () => void }) {
  const [frequency, setFrequency] = useState(config?.frequency ?? 'daily')
  const [at, setAt] = useState(config?.at ?? '09:00')
  const [confirmed, setConfirmed] = useState(false)
  const [preview, setPreview] = useState<RunPreview>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    let stale = false
    void Workbench.previewRun({ suiteID: suite.id })
      .then((p) => {
        if (!stale) setPreview(p)
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [suite.id])
  const problem =
    preview?.browser === 'api'
      ? '接口测试需要在桌面端逐批确认'
      : preview?.modelIssue
        ? preview.modelIssue
        : preview?.unmapped.length
          ? '请先补齐全部站点映射'
          : preview?.cases.some((c) => c.write)
            ? '写入型接口需手动确认，不能定时运行'
            : preview?.cases.find((c) => c.issue)?.issue
  async function save(enabled: boolean) {
    setPending(true)
    try {
      await Workbench.setTimedSuite({ suiteID: suite.id, frequency, at, previewKey: preview?.previewKey ?? '' }, enabled)
      await refresh()
      onNotice(enabled ? '已启用定时运行' : '已关闭定时运行')
      close()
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
      <DialogContent className="preset-dialog" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>定时运行 · {suite.name}</DialogTitle>
          <DialogDescription>
            仅在桌面工作台打开时，按本机时间检查。错过时间或同一套件仍在运行时跳过本次。运行条件变化会暂停，结果在工作台内通知。
          </DialogDescription>
        </DialogHeader>
        {config?.paused && <Message>{config.paused}</Message>}
        <div className="access-settings">
          <label>
            执行周期
            <Picker
              label="执行周期"
              value={frequency}
              options={options}
              disabled={pending}
              onChange={(v) => {
                setConfirmed(false)
                setFrequency(v)
              }}
            />
          </label>
          {frequency === 'hourly' ? (
            <Picker
              label="每小时的分钟数"
              value={at.slice(-2)}
              disabled={pending}
              onChange={(v) => {
                setConfirmed(false)
                setAt('00:' + v)
              }}
              options={Array.from({ length: 60 }, (_, i) => ({
                value: String(i).padStart(2, '0'),
                label: '每小时第 ' + i + ' 分钟',
              }))}
            />
          ) : (
            <label>
              执行时间
              <Input
                type="time"
                required
                disabled={pending}
                value={at}
                onChange={(e) => {
                  setConfirmed(false)
                  setAt(e.target.value)
                }}
              />
            </label>
          )}
        </div>
        {!preview && !error && <Spinner />}
        {preview && (
          <>
            <p className="console-hint">
              {preview.environment || '用例原址'} · {preview.cases.length} 条 · 并行 {preview.workers} 条 ·{' '}
              {preview.model || (preview.modelIssue ? '需配置模型' : '免模型')}
              {preview.replanningLimit != null && ' · 每步重新规划上限 ' + replanningLabel(preview.replanningLimit)}
            </p>
            <div className="target-list timed-targets">
              {preview.cases.map((c) => (
                <div key={c.id}>
                  <strong>
                    {c.name}
                    {c.login ? ' · 使用网站账号' : ''}
                  </strong>
                  <code>
                    {c.method} {c.url}
                  </code>
                </div>
              ))}
            </div>
          </>
        )}
        {(problem || error) && <Message>{problem || error}</Message>}
        <label className="timed-consent">
          <Checkbox checked={confirmed} disabled={!preview || !!problem || pending} onCheckedChange={setConfirmed} />
          已核对以上地址和用例。我允许重复执行，了解可能产生网站写入、账号登录或模型费用。
        </label>
        <DialogFooter>
          {config && (
            <Button variant="outline" disabled={pending} onClick={() => void save(false)}>
              关闭定时运行
            </Button>
          )}
          <Button variant="outline" disabled={pending} onClick={close}>
            取消
          </Button>
          <Button disabled={!!error || !!problem || !confirmed || !preview || !at || pending} onClick={() => void save(true)}>
            {pending && <Spinner />}确认启用
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
