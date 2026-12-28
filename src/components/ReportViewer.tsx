import { browserLabel, dateText, duration, errorText, timeText } from '@/desktop'
import { canReadDraft, evidenceOffset, failedStep, separateCaseError } from '@/lib/evidence'
import { useTheme } from '@/lib/theme'
import { Workbench, type Run } from '@/mygo'
import '@/styles/report.css'
import { ArrowLeft, Clipboard, CodeXml, Film, Image as ImageIcon, Video, ZoomIn, ZoomOut } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { explainFailure } from '../../e2e/failures'
import { APIResult } from './APIResult'
import { IconButton, Message, Status } from './shared'
import { SourcePanel } from './SourcePanel'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Spinner } from './ui/spinner'
import VisualReview from './VisualReview'
const ScriptEditor = lazy(() => import('./ScriptEditor'))
const RecordingPlayer = lazy(() => import('./RecordingPlayer'))
export type ReportPage = 'report' | 'replay' | 'screenshot' | 'script' | 'video'
export type Panel = { kind: ReportPage; index: number }
const titles = {
  report: '测试报告',
  replay: 'Midscene 回放',
  video: '连续录屏',
  screenshot: '页面截图',
  script: '生成的 Playwright 脚本',
}
function Summary({ run, open }: { run: Run; open: (panel: Panel) => void }) {
  const count = (s: string) => run.cases.filter((c) => c.status === s).length
  return (
    <div className="report-summary">
      <p className="console-hint">
        {run.suiteName && run.suiteName + ' · '}
        {run.environmentName || (run.cases.some((c) => c.origin) ? '用例原址' : run.smoke ? '本地自检' : '历史站点未知')}
      </p>
      <div className="report-counts">
        <span>
          共 <b>{run.cases.length}</b> 条
        </span>
        {run.workers > 1 && (
          <span>
            并行 <b>{run.workers}</b> 条
          </span>
        )}
        <span className="pass-text">
          通过 <b>{count('passed')}</b>
        </span>
        <span className="failure-text">
          失败 <b>{count('failed')}</b>
        </span>
        <span>
          已停止 <b>{count('canceled')}</b>
        </span>
        {count('skipped') > 0 && (
          <span>
            已跳过 <b>{count('skipped')}</b>
          </span>
        )}
        <span>
          耗时 <b>{duration(run.duration)}</b>
        </span>
      </div>
      {run.error && <Message>{run.error}</Message>}
      {run.cases.map((item, index) => (
        <article key={item.id}>
          <header>
            <strong>
              {index + 1}. {item.name}
            </strong>
            <Status status={item.status} />
            <span>
              {run.smoke
                ? '浏览器自检'
                : item.mode === 'api'
                  ? item.flow
                    ? '接口动线'
                    : '接口测试'
                  : item.mode === 'script'
                    ? run.browser === 'ego'
                      ? 'ego lite 脚本'
                      : 'Playwright 脚本'
                    : item.mode === 'yaml'
                      ? 'Midscene YAML'
                      : 'AI 操作'}
            </span>
            <span>{duration(item.duration)}</span>
          </header>
          {item.snapshot && (
            <p className="console-hint">
              {item.snapshot.engine} {item.snapshot.version} · {item.snapshot.platform} · {item.snapshot.width} ×{' '}
              {item.snapshot.height} · {item.snapshot.color === 'dark' ? '深色' : '浅色'}
            </p>
          )}
          {item.evidence && (
            <p>
              控制台错误 {item.evidence.console} · 未捕获异常 {item.evidence.exceptions} · 网络失败 {item.evidence.network} ·
              模拟命中 {item.evidence.mockHits}
            </p>
          )}
          {item.visual && <VisualReview key={run.id + index} id={run.id} index={index} result={item.visual} />}
          {item.api ? <APIResult stats={item.api} /> : item.origin && <p className="console-hint">{item.origin}</p>}
          <ol>
            {item.steps.map((step, i) => (
              <li key={i}>
                <time>{timeText(step.at)}</time>
                {step.text}{' '}
                {step.status && (
                  <>
                    <Status status={step.status} /> {duration(step.duration ?? 0)}
                  </>
                )}
                {step.error && <p className="failure-text">{step.error}</p>}
              </li>
            ))}
          </ol>
          {item.status === 'failed' && !failedStep(item) && <p className="console-hint">定位信息不足，无法确定具体失败步骤。</p>}
          {separateCaseError(item) && (
            <p className="failure-text">
              {item.api ? [item.failureKind, item.error].filter(Boolean).join(' · ') : explainFailure(item.error)}
            </p>
          )}
          <SourcePanel runID={run.id} item={item} />
          <footer>
            {item.screenshot && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'screenshot', index })}>
                <ImageIcon />
                查看截图
              </Button>
            )}
            {item.video && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'video', index })}>
                <Video />
                连续录屏
              </Button>
            )}
            {run.replay && item.mode !== 'script' && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'replay', index })}>
                <Film />
                回放此用例
              </Button>
            )}
            {canReadDraft(run, item) && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'script', index })}>
                <CodeXml />
                {item.generated ? '查看脚本' : '从回放恢复脚本'}
              </Button>
            )}
          </footer>
        </article>
      ))}
    </div>
  )
}
export function Shot({ runId, index }: { runId: string; index: number }) {
  const [src, setSrc] = useState('')
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(false)

  useEffect(() => {
    let disposed = false
    const load = Workbench.screenshot(runId, index)
    void load
      .then((data) => {
        if (!disposed) setSrc(data)
      })
      .catch((e) => {
        if (!disposed) setError(errorText(e))
      })
    return () => {
      disposed = true
    }
  }, [runId, index])
  if (error) return <Message>{error}</Message>
  if (!src)
    return (
      <div className="loading">
        <Spinner />
        读取截图
      </div>
    )
  return (
    <div className={zoom ? 'image-view enlarged' : 'image-view'}>
      <div className="image-scroll">
        <div className="frame-image">
          <img src={src} alt="用例结束时的页面" onClick={() => setZoom(!zoom)} />
        </div>
      </div>
      <IconButton icon={zoom ? ZoomOut : ZoomIn} label={zoom ? '适应窗口' : '查看原图'} onClick={() => setZoom(!zoom)} />
    </div>
  )
}
function Media({
  run,
  kind,
  index,
  close,
  onSelect,
}: {
  onSelect: (index: number) => void
  run: Run
  kind: 'replay' | 'video'
  index: number
  close: () => void
}) {
  const iframe = useRef<HTMLIFrameElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const { resolved } = useTheme()
  // Keep the frame URL stable so a theme change preserves the current case and playback position.
  const [initialTheme] = useState(resolved)
  const [url, setURL] = useState('')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [time, setTime] = useState(0)
  useEffect(() => {
    let disposed = false
    void Workbench.mediaURL(run.id, kind, index)
      .then((value) => {
        if (!disposed) setURL(value)
      })
      .catch((e) => {
        if (!disposed) setError(errorText(e))
      })
    return () => {
      disposed = true
    }
  }, [run.id, index, kind])
  useEffect(() => {
    if (kind !== 'replay') return
    function receive(e: MessageEvent) {
      if (!iframe.current || e.source !== iframe.current.contentWindow) return
      if (e.data?.type === 'midscene:case' && Number.isInteger(e.data.index) && run.cases[e.data.index]) onSelect(e.data.index)
      if (e.data === 'midscene:ready') setReady(true)
      if (e.data === 'midscene:close') close()
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [kind, close, onSelect, run.cases])
  useEffect(() => {
    // The sandboxed report has an opaque origin. Only send the resolved appearance to this frame.
    if (kind === 'replay' && ready) iframe.current?.contentWindow?.postMessage({ type: 'midscene:theme', theme: resolved }, '*')
  }, [kind, ready, resolved])
  useEffect(() => {
    if (!url || ready) return
    const timer = setTimeout(() => setError('无法载入回放，请检查本机运行记录后重试。'), 20000)
    return () => clearTimeout(timer)
  }, [ready, url])
  if (error) return <Message>{error}</Message>
  const item = run.cases[index]
  const steps = item?.steps ?? []
  // ego lite starts recording after navigation. Match steps to this case's
  // first encoded frame even when pages load at very different speeds.
  const origin = item?.videoStarted || steps[0]?.at || 0
  const seek = item ? evidenceOffset(item) : undefined
  const offsets = steps.map((step) => Math.max(0, (step.at - origin) / 1000))
  const active = offsets.reduce((last, offset, i) => (offset <= time ? i : last), 0)
  return (
    <div className="media-host">
      {!ready && (
        <div className="loading">
          <Spinner />
          正在打开{titles[kind]}
        </div>
      )}
      {url &&
        (kind === 'replay' ? (
          <iframe
            ref={iframe}
            title="Midscene 原版回放"
            src={url + '?theme=' + initialTheme}
            sandbox="allow-scripts allow-downloads"
            referrerPolicy="no-referrer"
            allowFullScreen
          />
        ) : (
          <div className="recording">
            <Suspense fallback={null}>
              <RecordingPlayer
                ref={video}
                src={url}
                autoPlay
                muted
                onLoadedMetadata={(e) => {
                  if (seek !== undefined) {
                    const player = e.currentTarget
                    player.currentTime = Number.isFinite(player.duration)
                      ? Math.min(seek, Math.max(0, player.duration - 0.1))
                      : seek
                  }
                  setReady(true)
                }}
                onError={() => setError('当前浏览器无法播放录屏，请检查视频文件或安装 FFmpeg 后重新录制。')}
                onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                onRateChange={(e) => setSpeed(e.currentTarget.playbackRate)}
                aria-label="浏览器连续录屏"
              />
            </Suspense>
            <div className="recording-controls">
              {seek !== undefined && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (video.current) video.current.currentTime = seek
                  }}
                >
                  失败前 3 秒
                </Button>
              )}
              <span>跳转到步骤</span>
              <select
                aria-label="跳转到步骤"
                value={active}
                onChange={(e) => {
                  const seconds = offsets[Number(e.target.value)]
                  if (video.current && seconds !== undefined)
                    video.current.currentTime = Math.min(seconds, video.current.duration)
                }}
              >
                {steps.map((step, i) => (
                  <option value={i} key={i}>
                    {i + 1}. {step.text}
                  </option>
                ))}
              </select>
              <select
                aria-label="播放速度"
                value={speed}
                onChange={(e) => {
                  if (video.current) video.current.playbackRate = Number(e.target.value)
                }}
              >
                {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
            </div>
          </div>
        ))}
    </div>
  )
}
function Script({ run, index }: { run: Run; index: number }) {
  const [script, setScript] = useState('')
  const [copied, setCopied] = useState(false)
  const [attempt, retry] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let disposed = false
    void Workbench.generatedScript(run.id, index)
      .then((data) => {
        if (!data.trim()) throw Error('未找到可转换的操作记录')
        if (!disposed) setScript(data)
      })
      .catch((e) => {
        if (!disposed) setError(errorText(e))
      })
    return () => {
      disposed = true
    }
  }, [run.id, index, attempt])
  if (error && !script)
    return (
      <div className="generated-view">
        <Message>{error}</Message>
        <p>重新读取只检查本次运行记录，不会再次操作网站。</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setError('')
            retry(attempt + 1)
          }}
        >
          重新读取
        </Button>
      </div>
    )
  if (script)
    return (
      <div className="generated-view">
        <p>根据实际操作生成。可在用例详情中载入最近草稿，或复制此版本到脚本编辑区。</p>
        {error && <Message onClose={() => setError('')}>{error}</Message>}
        <Suspense fallback={<Spinner />}>
          <ScriptEditor value={script} readOnly />
        </Suspense>
        <Button
          onClick={() =>
            void navigator.clipboard
              .writeText(script)
              .then(() => setCopied(true))
              .catch((e) => setError(errorText(e)))
          }
        >
          <Clipboard />
          {copied ? '已复制' : '复制脚本'}
        </Button>
      </div>
    )
  return (
    <div className="loading">
      <Spinner />
      正在读取运行记录
    </div>
  )
}
export function ReportViewer({ run, initial, close }: { run: Run; initial: Panel; close: () => void }) {
  const [panel, setPanel] = useState(initial)
  const { kind, index } = panel
  const selectedReplay = useRef(index)
  function open(next: Panel) {
    // The iframe may still be loading when the user switches to the video.
    // Keep the requested case until the viewer reports its own selection.
    if (next.kind === 'replay') selectedReplay.current = next.index
    setPanel(next)
  }
  const selectCase = (i: number) => {
    selectedReplay.current = i
  }
  function showVideo(indices: number[]) {
    const which = kind === 'replay' ? selectedReplay.current : index
    open({ kind: 'video', index: indices.includes(which) ? which : indices[0]! })
  }
  const videos = run.cases.flatMap((c, i) => (c.video ? [i] : []))
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className={`report-dialog report-${kind}`}>
        <div className="report-bar">
          <DialogHeader>
            <DialogTitle>
              {titles[kind]} <Status status={run.status} />
            </DialogTitle>
            <DialogDescription>
              {dateText(run.started)} · {run.smoke ? '浏览器自检' : run.model || '免模型'} · {browserLabel(run)}
              {index >= 0 && kind !== 'replay' ? ' · ' + (run.cases[index]?.name ?? '') : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="report-tabs">
            {kind !== 'report' && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: 'report', index: -1 })}>
                <ArrowLeft />
                返回报告
              </Button>
            )}
            {run.replay && kind !== 'replay' && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => open({ kind: 'replay', index: run.cases[index]?.mode === 'script' ? -1 : index })}
              >
                <Film />
                Midscene 回放
              </Button>
            )}
            {videos.length > 0 && kind !== 'video' && (
              <Button size="sm" variant="outline" onClick={() => showVideo(videos)}>
                <Video />
                连续录屏
              </Button>
            )}
            {kind === 'video' && videos.length > 1 && (
              <select
                aria-label="选择录屏用例"
                value={index}
                onChange={(e) => open({ kind: 'video', index: Number(e.target.value) })}
              >
                {videos.map((i) => (
                  <option key={i} value={i}>
                    {i + 1}. {run.cases[i]?.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
        {kind === 'report' ? (
          <Summary run={run} open={open} />
        ) : kind === 'script' ? (
          <Script index={index} run={run} />
        ) : kind === 'screenshot' ? (
          <Shot runId={run.id} index={index} />
        ) : (
          <Media key={kind + index} onSelect={selectCase} kind={kind} index={index} run={run} close={close} />
        )}
      </DialogContent>
    </Dialog>
  )
}
