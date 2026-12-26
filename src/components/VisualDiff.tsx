import { errorText } from '@/desktop'
import { highlightChanges } from '@/lib/difference'
import { ScanSearch } from 'lucide-react'
import { useState, useRef, type RefObject } from 'react'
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
  async function compare() {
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
      const frame = pixels(a)
      const count = highlightChanges(frame.data, pixels(b).data, Number(threshold))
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
    }
  }
  return (
    <div className="diff-tools">
      <div className="console-actions">
        <Picker
          label="颜色通道容差"
          options={tolerances}
          value={threshold}
          onChange={(v) => {
            setThreshold(v)
            setResult('')
          }}
        />
        <Button size="sm" variant="outline" onClick={() => void compare()}>
          <ScanSearch />
          标记差异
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
