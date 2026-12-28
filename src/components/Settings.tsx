import { desktop, previewMessage } from '@/desktop'
import { workerLimit } from '@/lib/concurrency'
import { legacyTrialLimit, readReplanning, replanningInput, saveLegacyTrialLimit } from '@/lib/replanning'
import { ManageRuntime } from '@/lib/runtime'
import { Workbench, type TaskBoard, type VideoUsage, type Workspace } from '@/mygo'
import '@/styles/agent.css'
import '@/styles/regression.css'
import { HardDrive, Save, Settings2, Trash2 } from 'lucide-react'
import { useContext, useEffect, useState } from 'react'
import { Appearance } from './Appearance'
import { AssetBackup } from './AssetBackup'
import { ReplanningField } from './ReplanningField'
import { Confirm, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

function size(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024
    i++
  }
  return bytes.toFixed(i ? 1 : 0) + ' ' + units[i]
}
interface Props {
  library: Workspace
  board: TaskBoard
  refresh: () => Promise<Workspace>
  onNotice: (message: string) => void
  onError: (error: unknown) => void
}
const policies = [
  { value: 'all', label: '保留全部录屏' },
  { value: 'failed', label: '仅保留失败录屏' },
  { value: 'off', label: '关闭录屏' },
]
const ages = [7, 14, 30, 60, 90, 180, 0].map((n) => ({ value: String(n), label: n ? n + ' 天前的录屏' : '所有已完成批次' }))
interface Candidate {
  usage: VideoUsage
  before: number
  passedOnly: boolean
  days: string
}
export default function Settings({ library, board, refresh, onError, onNotice }: Props) {
  const manage = useContext(ManageRuntime)
  const [workers, setWorkers] = useState(String(library.agent?.workers || board.limit))
  const [video, setVideo] = useState(library.video || 'all')
  const [tokens, setTokens] = useState(String(library.monthlyTokens ?? 0))
  const [planning, setPlanning] = useState(() =>
    replanningInput(library.legacyPlanning ? legacyTrialLimit(localStorage) : library.replanningLimit),
  )
  const limit = readReplanning(planning)
  const validTokens = /^\d+$/.test(tokens) && Number.isSafeInteger(Number(tokens))
  const [days, setDays] = useState('30')
  const [passedOnly, setPassedOnly] = useState(true)
  const [pending, setPending] = useState(false)
  const [scan, setScan] = useState(0)
  const [scanFailed, setScanFailed] = useState(false)
  const [estimate, setEstimate] = useState<Candidate>()
  const [confirm, setConfirm] = useState<Candidate>()
  const n = workerLimit(workers)
  useEffect(() => {
    if (!desktop) return
    let stale = false
    const before = Date.now() - Number(days) * 86400000
    void Workbench.videoUsage(before, passedOnly)
      .then((usage) => {
        if (!stale) {
          setScanFailed(false)
          setEstimate({ usage, before, passedOnly, days })
        }
      })
      .catch((e) => {
        if (!stale) {
          setEstimate(undefined)
          setScanFailed(true)
          onError(e)
        }
      })
    return () => {
      stale = true
    }
  }, [board.revision, days, passedOnly, onError, scan])
  async function save() {
    if (!n || !desktop || !validTokens || limit === null) return
    setPending(true)
    try {
      await Workbench.saveRunSettings({
        workers: n,
        video,
        monthlyTokens: Number(tokens),
        ...(library.legacyPlanning || limit == null ? {} : { replanningLimit: limit }),
      })
      if (library.legacyPlanning) saveLegacyTrialLimit(localStorage, limit)
      await refresh()
      onNotice('已保存运行设置')
    } catch (e) {
      onError(e)
    } finally {
      setPending(false)
    }
  }
  async function clean(candidate: Candidate) {
    setPending(true)
    try {
      const usage = await Workbench.cleanVideos(candidate.before, candidate.passedOnly, candidate.usage.previewKey)
      setEstimate({ ...candidate, usage })
      onNotice('录屏清理完成')
    } catch (e) {
      setEstimate(undefined)
      setScan((v) => v + 1)
      onError(e)
    } finally {
      setPending(false)
    }
  }
  const current = estimate?.days === days && estimate.passedOnly === passedOnly ? estimate : undefined
  return (
    <main className="console-page">
      <Appearance />
      <div className="console-actions">
        <Button variant="outline" onClick={manage}>
          <HardDrive /> 管理运行环境
        </Button>
        <span className="console-hint">检测 Node.js、Playwright 和浏览器，按需安装执行组件。</span>
      </div>
      <section className="surface console-section">
        <div className="console-heading">
          <h2>
            <Settings2 />
            执行与录屏
          </h2>
          <Button size="sm" disabled={!desktop || !n || !validTokens || limit === null || pending} onClick={() => void save()}>
            <Save />
            保存设置
          </Button>
        </div>
        <div className="access-settings">
          <label>
            全局并行数
            <Input
              type="number"
              min={1}
              step={1}
              aria-invalid={!n}
              value={workers}
              disabled={!desktop || pending}
              onChange={(e) => setWorkers(e.target.value)}
            />
          </label>
          <Picker label="录屏保留策略" options={policies} value={video} onChange={setVideo} disabled={!desktop || pending} />
        </div>
        <p className="console-hint">
          桌面端、CLI 和 MCP 共享并行上限。调低上限后，正在执行的用例会继续完成。录屏策略仅对新批次生效。
        </p>
        <ReplanningField value={planning} onChange={setPlanning} disabled={!desktop || pending} />
        <p className="console-hint">
          {library.legacyPlanning
            ? '当前连接的是旧版后台，此设置仅保存在本机并用于提示词试跑。切换到新版后台后可设置所有 AI 用例的默认上限。'
            : '自动模式下，提示词试跑不限轮次，常规用例沿用环境配置或模型默认值。修改后对新批次生效，试跑时可单独调整。受影响的定时套件需重新确认。'}
          每个 AI 操作独立计数，首次规划不计入。轮次越多，耗时和费用可能越高。单条用例仍限时 180 秒。
        </p>
        <label className="preset-field">
          每月 Token 提醒额度
          <Input
            type="number"
            min={0}
            step={1}
            value={tokens}
            onChange={(event) => setTokens(event.target.value)}
            aria-invalid={!validTokens}
            disabled={!desktop || pending}
          />
        </label>
        <p className="console-hint">
          设为 0 关闭。按本机自然月统计已结束批次的已记录用量。达到 80% 或用完时，AI 用量和运行预览会提示，不会阻止执行。
        </p>
        {!validTokens && <p className="console-negative">请填写不小于 0 的安全整数。</p>}
        {!desktop && <p className="console-hint">{previewMessage}</p>}
      </section>
      <section className="surface console-section">
        <div className="console-heading">
          <h2>
            <HardDrive />
            录屏空间
          </h2>
          {estimate && (
            <span>
              {estimate.usage.files} 个文件 · {size(estimate.usage.bytes)}
            </span>
          )}
        </div>
        <div className="access-settings">
          <Picker label="清理范围" options={ages} value={days} onChange={setDays} disabled={!desktop || pending} />
          <label>
            <Checkbox checked={passedOnly} disabled={!desktop || pending} onCheckedChange={setPassedOnly} />
            仅清理通过用例
          </label>
        </div>
        <p className="console-hint">按批次开始时间筛选。保留运行记录、步骤、截图和 Midscene 回放。清理后无法恢复录屏。</p>
        {desktop && (
          <div className="console-heading">
            {current ? (
              <span>
                可清理 {current.usage.eligible} 个文件 · 释放 {size(current.usage.reclaimable)}
              </span>
            ) : scanFailed ? (
              <Button
                variant="outline"
                onClick={() => {
                  setScanFailed(false)
                  setScan((v) => v + 1)
                }}
              >
                重新扫描录屏
              </Button>
            ) : (
              <Spinner />
            )}
            <Button variant="outline" disabled={!current?.usage.eligible || pending} onClick={() => setConfirm(current)}>
              <Trash2 />
              清理录屏
            </Button>
          </div>
        )}
      </section>
      <AssetBackup
        onNotice={onNotice}
        onRestored={async (group, settings) => {
          if (settings) {
            setWorkers(String(settings.workers))
            setVideo(settings.video)
            setTokens(String(settings.monthlyTokens ?? 0))
            if (!library.legacyPlanning) setPlanning(replanningInput(settings.replanningLimit))
          }
          await refresh()
          onNotice('已恢复到「' + group + '」')
        }}
      />
      {confirm && (
        <Confirm
          title="永久删除所选录屏？"
          description={
            (confirm.passedOnly ? '仅清理通过用例。' : '包含失败和中断用例。') +
            '将移除 ' +
            confirm.usage.eligible +
            ' 个录屏文件，约 ' +
            size(confirm.usage.reclaimable) +
            '。此操作无法撤销。'
          }
          action="永久删除"
          onClose={() => setConfirm(undefined)}
          onConfirm={() => void clean(confirm)}
        />
      )}
    </main>
  )
}
