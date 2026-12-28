import { desktop, errorText } from '@/desktop'
import { credentialStore } from '@/lib/platform'
import { replanningLabel } from '@/lib/replanning'
import { Workbench, type BackupPreview, type RunSettings } from '@/mygo'
import { Archive, Download, FileInput } from 'lucide-react'
import { useRef, useState } from 'react'
import { Message } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Spinner } from './ui/spinner'

interface Props {
  onRestored: (group: string, settings?: RunSettings) => Promise<void>
  onNotice: (message: string) => void
}
export function AssetBackup({ onRestored, onNotice }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(false)
  const [trusted, setTrusted] = useState(false)
  const [backup, setBackup] = useState<{ source: string; preview: BackupPreview }>()
  const p = backup?.preview
  function close() {
    setBackup(undefined)
    setError('')
  }
  async function perform(fn: () => Promise<void>) {
    if (pending || !desktop) return
    setPending(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  async function inspect(input: File) {
    const source = await input.text()
    const preview = await Workbench.previewBackup(source)
    setTrusted(false)
    setSettings(false)
    setBackup({ source, preview })
  }
  async function restore() {
    if (!backup || !trusted) return
    const restored = await Workbench.restoreAssets(backup.source, backup.preview.previewKey, settings)
    close()
    await onRestored(restored.group, settings ? restored.settings : undefined)
  }
  return (
    <section className="surface console-section">
      <div className="console-heading">
        <h2>
          <Archive />
          测试资产备份
        </h2>
        <div className="console-actions">
          <input
            type="file"
            ref={file}
            hidden
            accept=".json,application/json"
            aria-label="选择测试资产备份"
            onChange={(e) => {
              const input = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              if (input) void perform(() => inspect(input))
            }}
          />
          <Button size="sm" variant="outline" disabled={!desktop || pending} onClick={() => file.current?.click()}>
            <FileInput />
            从备份恢复
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!desktop || pending}
            onClick={() =>
              void perform(async () => {
                if (await Workbench.backupAssets()) onNotice('已导出测试资产')
              })
            }
          >
            <Download />
            导出备份
          </Button>
        </div>
      </div>
      <p className="console-hint">
        备份项目、用例、套件、环境、接口覆盖清单、共享数据集、公共步骤和运行设置。排除文件授权、视觉基线、账号、{credentialStore}
        中的密钥、模型配置、Agent 授权、版本、草稿与报告。用例、脚本和数据以明文保存，请妥善保管。
      </p>
      {!backup && pending && <Spinner />}
      {!backup && error && <Message onClose={() => setError('')}>{error}</Message>}
      {p && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!pending && !v) close()
          }}
        >
          <DialogContent className="preset-dialog" showCloseButton={!pending}>
            <DialogHeader>
              <DialogTitle>恢复为独立副本</DialogTitle>
              <DialogDescription>
                在「{p.group}
                」下创建新项目和用例。套件、环境、数据集和公共步骤重名时自动编号，现有资产保留。网站账号和接口凭据需重新配置。
              </DialogDescription>
            </DialogHeader>
            <div className="analysis-summary">
              <span>项目 {p.projects}</span>
              <span>用例 {p.cases}</span>
              <span>套件 {p.suites}</span>
              <span>环境 {p.environments}</span>
              <span>公共步骤 {p.steps}</span>
              <span>共享数据集 {p.datasets}</span>
              <span>接口覆盖清单 {p.catalogs}</span>
            </div>
            {p.missing > 0 && <Message>套件中有 {p.missing} 条失效引用，恢复后需要手动处理。</Message>}
            <label className="console-actions">
              <Checkbox disabled={pending} checked={settings} onCheckedChange={setSettings} />
              同时替换运行设置（并行 {p.settings.workers} 条 ·{' '}
              {p.settings.video === 'off' ? '关闭录屏' : p.settings.video === 'failed' ? '仅保留失败录屏' : '保留全部录屏'} · 每月
              Token 提醒 {p.settings.monthlyTokens || '关闭'} · 重新规划上限 {replanningLabel(p.settings.replanningLimit)}）
            </label>
            <label className="console-actions">
              <Checkbox disabled={pending} checked={trusted} onCheckedChange={setTrusted} />
              我信任此备份的来源，运行前会检查脚本和目标地址
            </label>
            {error && <Message>{error}</Message>}
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={close}>
                取消
              </Button>
              <Button disabled={!trusted || pending || !!error} onClick={() => void perform(restore)}>
                {pending && <Spinner />}恢复副本
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
