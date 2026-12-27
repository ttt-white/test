import '@/styles/help.css'
import { guideTitle } from '@/brand'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { desktop, previewMessage } from '@/desktop'
import { Button } from './ui/button'
export default function WorkbenchHelp({
  missing,
  envMessage,
  apiOnly,
  openRuntime,
  busy,
  close,
  smoke,
  models,
}: {
  missing: boolean
  envMessage: string
  apiOnly: boolean
  openRuntime: () => void
  busy: boolean
  close: () => void
  smoke: () => void
  models: () => void
}) {
  const chapter = missing ? '#models' : apiOnly ? '#api' : ''
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="guide-dialog">
        <DialogHeader>
          <DialogTitle>{missing ? '先连接一个模型' : guideTitle}</DialogTitle>
          <DialogDescription>
            {missing ? envMessage : desktop ? '在目录中选择章节，点右上角的关闭按钮返回工作台。' : previewMessage}
          </DialogDescription>
        </DialogHeader>
        <iframe
          title={guideTitle + '正文'}
          sandbox="allow-same-origin"
          src={'/user-guide.html' + chapter}
          onLoad={({ currentTarget }) => {
            const guide = currentTarget.contentDocument
            if (!guide) return
            guide.documentElement.classList.toggle('dark', document.documentElement.classList.contains('dark'))
            // Keyboard events in the manual do not reach the parent dialog.
            guide.addEventListener('keydown', (event) => {
              if (event.key === 'Escape') close()
            })
          }}
        />
        <div className="guide-actions">
          <Button variant="outline" size="sm" onClick={openRuntime}>
            运行环境
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              close()
              smoke()
            }}
          >
            浏览器自检
          </Button>
          <Button
            size="sm"
            onClick={() => {
              close()
              models()
            }}
          >
            配置模型
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
