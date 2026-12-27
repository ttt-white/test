import { errorText } from '@/desktop'
import { Workbench, type VisualResult } from '@/mygo'
import { useState } from 'react'
import { Confirm, Message } from './shared'
import { Button } from './ui/button'

export default function VisualReview({ id, index, result }: { id: string; index: number; result: VisualResult }) {
  const [images, setImages] = useState<string[]>([])
  const [approved, setApproved] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function load() {
    setPending(true)
    setError('')
    try {
      setImages(
        await Promise.all([
          Workbench.screenshot(id, index),
          ...(result.baseHash ? [Workbench.visualImage(id, index, 'base')] : []),
          ...(result.state === 'changed' ? [Workbench.visualImage(id, index, 'diff')] : []),
        ]),
      )
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  async function approve() {
    setPending(true)
    setError('')
    try {
      await Workbench.approveVisual(id, index, result.currentHash!)
      setApproved(true)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="visual-review">
      <p>视觉回归 · {result.message}</p>
      {!images.length && result.currentHash && result.state !== 'error' && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void load()}>
          查看截图并审核
        </Button>
      )}
      {!!images.length && (
        <>
          <div>
            {images.map((src, i) => (
              <figure key={i}>
                <figcaption>{['当前图', '原基线', '差异图'][i]}</figcaption>
                <img src={src} alt={['当前截图', '批准的基线', '变化像素标记'][i]} />
              </figure>
            ))}
          </div>
          {approved ? (
            <p>已存为基线，下次执行生效。历史结果保持不变。</p>
          ) : (
            result.baseHash !== result.currentHash && (
              <Button size="sm" disabled={pending} onClick={() => setConfirm(true)}>
                批准当前截图为基线
              </Button>
            )
          )}
          <Button size="sm" variant="ghost" onClick={() => setImages([])}>
            收起图片
          </Button>
        </>
      )}
      {confirm && (
        <Confirm
          title="批准当前截图为基线？"
          description="新基线仅用于这一数据行及运行配置。请检查页面内容和动态区域遮罩。"
          action="批准基线"
          onConfirm={() => void approve()}
          onClose={() => setConfirm(false)}
        />
      )}
      {error && <Message>{error}</Message>}
    </section>
  )
}
