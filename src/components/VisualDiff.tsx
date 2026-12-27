import { errorText } from '@/desktop'
import { ScanSearch } from 'lucide-react'
import { useState, useRef, useEffect, type RefObject } from 'react'
import { Message, Picker } from './shared'
import { Button } from './ui/button'

const tolerances = [
  { value: '0', label: '精确比较' },
  { value: '16', label: '容差 16' },
  { value: '32', label: '容差 32' },
]
export function VisualDiff({ container }: { container: RefObject<HTMLDivElement | null> }) {
  const [threshold, setThreshold] = useState('16')
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const worker = useRef<Worker | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => () => worker.current?.terminate(), [])
  async function compare() {
    setBusy(true)
    setResult('')
    try {
      setError('')
      const [a, b] = container.current?.querySelectorAll('img') ?? []
      if (!a || !b) throw Error('两张截图加载完成后才能比较')
      await Promise.all([a.decode(), b.decode()])
      const el = canvas.current
      if (!el) return
      const w = a.naturalWidth,
        h = a.naturalHeight
      if (w !== b.naturalWidth || h !== b.naturalHeight)
        throw Error(
          '截图尺寸不同（' +
            w +
            ' × ' +
            h +
            ' 和 ' +
            b.naturalWidth +
            ' × ' +
            b.naturalHeight +
            '），请使用相同视口重新测试或并排检查。',
        )
      if (w * h > 16000000) throw Error('截图过大，请使用并排对照')
      el.width = w
      el.height = h
      const ctx = el.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw Error('无法创建差异图')
      function pixels(image: HTMLImageElement) {
        ctx!.clearRect(0, 0, w, h)
        ctx!.drawImage(image, 0, 0)
        return ctx!.getImageData(0, 0, w, h)
      }
      const current = pixels(a),
        baseline = pixels(b)
      const task = new Worker(new URL('../lib/difference.worker.ts', import.meta.url), { type: 'module' })
      worker.current = task
      const { frame, count } = await new Promise<{ frame: ImageData; count: number }>((resolve, reject) => {
        task.onmessage = (e) => resolve(e.data)
        task.onerror = () => reject(Error('无法计算截图差异，请重新比较'))
        task.postMessage({ frame: current, baseline, threshold: Number(threshold) }, [current.data.buffer, baseline.data.buffer])
      })
      if (canvas.current !== el) return
      ctx.putImageData(frame, 0, 0)
      setResult(
        '差异像素 ' +
          count.toLocaleString() +
          ' / ' +
          (w * h).toLocaleString() +
          ' · ' +
          ((100 * count) / (w * h)).toFixed(2) +
          '%',
      )
    } catch (e) {
      setError(errorText(e))
      setResult('')
    } finally {
      worker.current?.terminate()
      worker.current = null
      setBusy(false)
    }
  }
  return (
    <div className="diff-tools">
      <div className="console-actions">
        <Picker
          disabled={busy}
          label="颜色通道容差"
          options={tolerances}
          value={threshold}
          onChange={(v) => {
            setThreshold(v)
            setResult('')
          }}
        />
        <Button size="sm" disabled={busy} variant="outline" onClick={() => void compare()}>
          <ScanSearch />
          {busy ? '计算中…' : '标记差异'}
        </Button>
        {result && (
          <Button variant="ghost" size="sm" onClick={() => setResult('')}>
            收起差异图
          </Button>
        )}
        <span className="console-hint" role="status">
          {result || '单个颜色通道相差超过所选容差时标红。动态内容也会被标记。'}
        </span>
      </div>
      {error && <Message>{error}</Message>}
      <canvas ref={canvas} aria-label="截图差异标记" hidden={!result} />
    </div>
  )
}
