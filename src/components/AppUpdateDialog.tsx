import { appName } from '@/brand'
import type { UpdateState } from '@/lib/useAppUpdate'
import { Workbench } from '@/mygo'
import '@/styles/updates.css'
import { CheckCircle2, CircleAlert, Download, ExternalLink, RefreshCw, RotateCw } from 'lucide-react'
import changelog from '../../CHANGELOG.md?raw'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Field, FieldLabel } from './ui/field'
import { Spinner } from './ui/spinner'

// Display only headings, list items and text, never HTML from the feed.
function Notes({ notes, label = '更新日志' }: { notes: string; label?: string }) {
  return (
    <div className="update-notes" tabIndex={0} role="region" aria-label={label}>
      {notes
        .replaceAll('\r\n', '\n')
        .replace(/^(#{2,3} .+)$/gm, '\n\n$1\n\n')
        .trim()
        .split(/\n\s*\n/)
        .map((block, i) => {
          if (/^#{2,3} /.test(block)) return <h3 key={i}>{block.replace(/^#{2,3} /, '')}</h3>
          if (block.startsWith('- '))
            return (
              <ul key={i}>
                {block
                  .split(/^- /m)
                  .filter(Boolean)
                  .map((item, j) => (
                    <li key={j}>{item.trim()}</li>
                  ))}
              </ul>
            )
          return <p key={i}>{block}</p>
        })}
    </div>
  )
}

const history = changelog
  .replaceAll('\r\n', '\n')
  .split(/^## /m)
  .filter((section) => /^\[\d/.test(section))
  .map((section) => '## ' + section.replace(/^\[([^\]]+)\] - /, 'v$1 · '))
  .join('')

export default function AppUpdateDialog({ update, blocked }: { update: UpdateState; blocked: string }) {
  const { close, info, error, run, action } = update
  const { status, progress, version } = info
  const available = status === 'available'
  const ready = status === 'ready'
  const working = status === 'checking' || status === 'installing'
  const titles: Record<string, string> = {
    checking: '正在检查更新…',
    available: '发现新版本 ' + version,
    installing: progress >= 100 ? '正在校验并安装…' : '正在下载更新 ' + progress + '%',
    ready: '版本 ' + version + ' 已安装',
    current: '已是最新版本',
    disabled: '此安装位置或构建不支持升级',
    error: '检查更新失败',
  }
  const message = error || info.message
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="update-dialog">
        <DialogHeader>
          <DialogTitle>软件更新</DialogTitle>
          <DialogDescription>
            {appName} · 当前版本 {info.current || '开发版'}
            {update.lastChecked > 0 && (
              <span className="update-time">
                上次成功检查{' '}
                {new Date(update.lastChecked).toLocaleString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="update-body">
          <div role="status" className="update-status">
            {working ? (
              <Spinner aria-label="正在处理" />
            ) : ready || status === 'current' ? (
              <CheckCircle2 />
            ) : available ? (
              <Download />
            ) : (
              <CircleAlert />
            )}
            {titles[status]}
            {available && (
              <Button variant="ghost" size="icon-xs" aria-label="重新检查" title="重新检查" onClick={() => void run(false)}>
                <RefreshCw />
              </Button>
            )}
          </div>
          {status === 'installing' && <progress aria-label="更新下载进度" max={100} value={progress} />}
          {message && (
            <Alert variant={status === 'disabled' ? 'default' : 'destructive'}>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          {available && info.notes && <Notes notes={info.notes} />}
          {(ready || available) && (
            <p className="update-hint">
              {blocked ||
                (ready ? '重启后使用新版本，也可以稍后自行重新打开。' : '安装前会校验更新包的签名，完成后可选择何时重启。')}
            </p>
          )}
          {status !== 'installing' && !ready && (
            <details className="update-history">
              <summary>本机版本与历史更新日志</summary>
              <Notes notes={history} label="历史更新日志" />
            </details>
          )}
        </div>
        <div className="update-footer">
          {status !== 'disabled' && !ready && (
            <Field orientation="horizontal">
              <Checkbox id="auto-app-update" checked={update.automatic} onCheckedChange={update.changeAutomatic} />
              <FieldLabel htmlFor="auto-app-update">启动时和每天自动检查更新</FieldLabel>
            </Field>
          )}
          <div className="update-actions">
            <Button variant="ghost" size="sm" onClick={() => void action(Workbench.openAppReleases)}>
              <ExternalLink data-icon="inline-start" />
              历史版本
            </Button>
            <Button variant="outline" size="sm" onClick={close}>
              {available || ready ? '稍后' : '关闭'}
            </Button>
            {available ? (
              <Button size="sm" disabled={!!blocked} onClick={() => void run(true)}>
                <Download data-icon="inline-start" />
                {message ? '重试安装' : '下载并安装'}
              </Button>
            ) : ready ? (
              <Button size="sm" disabled={!!blocked} onClick={() => void action(Workbench.restartAfterUpdate)}>
                <RotateCw data-icon="inline-start" />
                立即重启
              </Button>
            ) : (
              !working &&
              status !== 'disabled' && (
                <Button size="sm" onClick={() => void run(false)}>
                  <RefreshCw data-icon="inline-start" />
                  重新检查
                </Button>
              )
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
