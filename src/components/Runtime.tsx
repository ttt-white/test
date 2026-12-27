import { desktop, errorText, previewMessage } from '@/desktop'
import { isWindows } from '@/lib/platform'
import type { RuntimeState } from '@/lib/runtime'
import { Workbench, type RuntimeComponent, type RuntimeInstall } from '@/mygo'
import '@/styles/runtime.css'
import {
  ArrowUpRight,
  Box,
  Boxes,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleDashed,
  Download,
  FileCode2,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Hexagon,
  Info,
  Monitor,
  MonitorPlay,
  PackageCheck,
  RefreshCw,
  RotateCw,
  ScanLine,
  SquareTerminal,
  Theater,
  Video,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Message } from './shared'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Spinner } from './ui/spinner'
import { Toggle } from './ui/toggle'

const groups = [
  { name: '执行组件', ids: ['node', 'npm', 'playwright', 'base', 'midscene'] },
  { name: '浏览器与录屏', ids: ['chromium', 'chromium-headless-shell', 'ffmpeg'] },
  { name: '可选工具', ids: ['firefox', 'webkit', 'chrome', 'msedge', 'system-ffmpeg', 'ego'], optional: true },
]
const icons: Record<string, LucideIcon> = {
  node: Hexagon,
  npm: Box,
  playwright: Theater,
  base: FileCode2,
  midscene: BrainCircuit,
  chromium: Globe,
  'chromium-headless-shell': SquareTerminal,
  ffmpeg: Video,
  firefox: Globe,
  webkit: Globe,
  chrome: Monitor,
  msedge: Monitor,
  'system-ffmpeg': Film,
  ego: MonitorPlay,
}
const states: Record<string, string> = {
  ready: '就绪',
  missing: '未安装',
  update: '待升级',
  incompatible: '校验失败',
  unknown: '待检测',
}
function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KiB'
  return bytes < 1073741824 ? (bytes / 1048576).toFixed(1) + ' MiB' : (bytes / 1073741824).toFixed(2) + ' GiB'
}

function InstallNotice({
  job,
  busy,
  cancel,
  retry,
  dismiss,
}: {
  job: RuntimeInstall
  busy: boolean
  cancel: () => void
  retry: () => void
  dismiss: () => void
}) {
  const running = job.status === 'running'
  const Icon = running ? Spinner : job.status === 'done' ? CheckCircle2 : CircleAlert
  return (
    <Alert className="install-progress" data-state={job.status} role={job.status === 'failed' ? 'alert' : 'status'}>
      <Icon />
      <div>
        <AlertTitle>{job.stage}</AlertTitle>
        {job.error && <AlertDescription>{job.error}</AlertDescription>}
        {running && (
          <div className="runtime-meter">
            <progress aria-label="组件安装进度" value={job.progress} max={100} />
            {job.progress}%
          </div>
        )}
      </div>
      <div className="runtime-actions">
        {running && (
          <Button size="xs" variant="outline" disabled={busy} onClick={cancel}>
            <X data-icon="inline-start" />
            取消安装
          </Button>
        )}
        {['failed', 'canceled'].includes(job.status) && (
          <Button size="xs" variant="outline" disabled={busy} onClick={retry}>
            <RotateCw data-icon="inline-start" />
            重试
          </Button>
        )}
        {!running && (
          <Button size="icon-xs" variant="ghost" aria-label="关闭安装提示" onClick={dismiss}>
            <X />
          </Button>
        )}
      </div>
    </Alert>
  )
}

function ComponentRow({
  item,
  busy,
  canInstall,
  active,
  failed,
  manual,
  install,
  chooseNode,
  downloadNode,
  verifyBrowser,
}: {
  item: RuntimeComponent
  busy: boolean
  canInstall: boolean
  active: boolean
  failed: boolean
  manual: boolean
  install: () => void
  chooseNode: (automatic: boolean) => void
  downloadNode: () => void
  verifyBrowser: (() => void) | undefined
}) {
  const [expanded, setExpanded] = useState(false)
  const { id, status, name, path, version, message, installable } = item
  const Icon = icons[id] ?? Box
  const ok = status === 'ready'
  const broken = status === 'incompatible'
  const verb = status === 'update' ? '升级' : broken || ok ? '修复' : '安装'
  const StatusIcon = active ? Spinner : failed || broken ? CircleAlert : ok ? CheckCircle2 : CircleDashed
  const repair = ok && ['playwright', 'base', 'midscene'].includes(id)
  const action = installable && (
    <Button variant="outline" size="xs" aria-label={verb + ' ' + name} disabled={busy || !canInstall} onClick={install}>
      {verb === '修复' ? <Wrench data-icon="inline-start" /> : <Download data-icon="inline-start" />}
      {verb}
    </Button>
  )
  const download = (
    <Button variant={ok ? 'ghost' : 'outline'} size="xs" onClick={downloadNode}>
      官方下载
      <ArrowUpRight data-icon="inline-end" />
    </Button>
  )
  const hasDetails = path || id === 'node' || repair || id === 'ego' || id === 'system-ffmpeg'
  return (
    <section className="runtime-row" aria-label={name} data-state={active ? 'running' : failed ? 'failed' : status}>
      <div className="runtime-icon" aria-hidden="true">
        <Icon />
      </div>
      <div className="runtime-description">
        <h4>
          {name}
          {version && (
            <code>
              {status === 'missing' ? '目标 ' : ''}
              {version}
            </code>
          )}
        </h4>
        {message && <p>{message}</p>}
      </div>
      <span className="runtime-size">{item.size > 0 ? size(item.size) : '—'}</span>
      <Badge className="runtime-state" variant="secondary">
        <StatusIcon />
        {active ? '安装中' : failed ? '安装失败' : states[status]}
      </Badge>
      <div className="runtime-actions">
        {id === 'node' && (
          <>
            <Button variant="outline" size="xs" disabled={busy} onClick={() => chooseNode(false)}>
              <FolderOpen data-icon="inline-start" />
              选择 Node
            </Button>
            {!ok && download}
          </>
        )}
        {!ok && !active && action}
        {(id === 'chrome' || id === 'msedge') && ok && (
          <Button size="xs" variant="outline" disabled={busy || !verifyBrowser} onClick={verifyBrowser}>
            验证可用性
          </Button>
        )}
      </div>
      {hasDetails && (
        <Button
          size="icon-xs"
          variant="ghost"
          className="runtime-expand"
          aria-label={name + ' 详情'}
          aria-expanded={expanded}
          aria-controls={'runtime-' + id}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown />
        </Button>
      )}
      {hasDetails && (
        <div className="runtime-detail" hidden={!expanded} id={'runtime-' + id}>
          {path && <code>{path}</code>}
          {item.size > 0 && <span className="runtime-mobile-size">占用 {size(item.size)}</span>}
          {repair && action}
          {id === 'node' && (
            <>
              {isWindows && <span>选择 Node.js 安装目录中的 node.exe，通常位于 C:\Program Files\nodejs。</span>}
              {manual && (
                <Button variant="outline" size="xs" disabled={busy} onClick={() => chooseNode(true)}>
                  恢复自动查找
                </Button>
              )}
              {ok && download}
            </>
          )}
          {id === 'ego' && (
            <p>
              {isWindows
                ? '在 ego lite 中启用 CLI，将 ego-browser.exe 所在目录加入 Path，重启工作台后重新检测。'
                : '在 ego lite 设置中启用 CLI，确认 ego-browser 位于系统 PATH、~/.local/bin 或 Homebrew 的 bin 目录，然后重新检测。'}
            </p>
          )}
          {id === 'system-ffmpeg' && (
            <p>
              {isWindows
                ? '将 ffmpeg.exe 所在目录加入 Path，重启工作台后重新检测。'
                : '可通过 Homebrew 安装 ffmpeg，完成后重新检测。'}
              未安装时会保留原始 WebM 录屏。
            </p>
          )}
        </div>
      )}
    </section>
  )
}

export default function Runtime({ runtime, onChange }: { runtime: RuntimeState; onChange: () => void }) {
  const { info, message, checking, refresh, job } = runtime
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState('')
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [dismissed, setDismissed] = useState('')
  const running = job?.status === 'running'
  const busy = running || checking || pending
  const components = info?.components ?? []
  const ready = (id: string) => components.some((c) => c.id === id && c.status === 'ready')
  const canInstall = ready('node') && ready('npm')
  const standard = components.filter((c) => !groups.some((g) => g.optional && g.ids.includes(c.id)))
  const missing = standard.filter((c) => c.status !== 'ready')
  const count = standard.length - missing.length
  const notice = job?.id && job.id !== dismissed ? job : undefined
  const current = notice?.current || notice?.component
  const failed = notice?.status === 'failed' ? current : undefined
  const filter = issuesOnly && missing.length > 0
  async function action(run: () => Promise<unknown>) {
    setProblem('')
    setPending(true)
    try {
      await run()
    } catch (error) {
      setProblem(errorText(error))
    } finally {
      setPending(false)
    }
  }
  function install(component: string) {
    void action(() => runtime.install(component))
  }
  function detect(check = false) {
    setProblem('')
    if (!running && job) setDismissed(job.id)
    void refresh(check).then(onChange)
  }
  function node(automatic: boolean) {
    void action(async () => {
      await Workbench.chooseNode(automatic)
      detect()
    })
  }
  return (
    <main className="runtime-page">
      <div className="runtime-content">
        {!desktop && <Message error={false}>{previewMessage}</Message>}
        {problem && <Message onClose={() => setProblem('')}>{problem}</Message>}
        {message && <p role="status">{message}</p>}
        {desktop && checking && !info && (
          <div className="loading">
            <Spinner />
            检测本机组件
          </div>
        )}
        {desktop && (
          <div className="runtime-head">
            {info && (
              <div className="runtime-summary" data-ready={!missing.length}>
                <div className="runtime-ring" aria-hidden="true">
                  <svg viewBox="0 0 48 48">
                    <circle cx="24" cy="24" r="21" />
                    <circle
                      cx="24"
                      cy="24"
                      r="21"
                      pathLength="100"
                      strokeDasharray={(100 * count) / (standard.length || 1) + ' 100'}
                    />
                  </svg>
                  {missing.length ? <Boxes /> : <PackageCheck />}
                </div>
                <div>
                  <h2>
                    {!canInstall
                      ? '请先配置 Node.js 和 npm'
                      : missing.length
                        ? missing.length + ' 项组件待处理'
                        : '标准组件已就绪'}
                  </h2>
                  <p>
                    标准组件 {count} / {standard.length} 就绪 <HardDrive /> 已占用{' '}
                    {size(components.reduce((total, c) => total + c.size, 0))}
                  </p>
                </div>
              </div>
            )}
            <div className="runtime-actions">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => detect()}>
                {checking ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}重新检测
              </Button>
              <Button size="sm" variant="outline" disabled={busy || !ready('node')} onClick={() => detect(true)}>
                <ScanLine data-icon="inline-start" />
                本地自检
              </Button>
              {info?.external && (
                <Button
                  size="sm"
                  disabled={busy || !canInstall || !missing.some((c) => c.installable)}
                  onClick={() => install('all')}
                >
                  <Download data-icon="inline-start" />
                  安装缺失组件
                </Button>
              )}
            </div>
          </div>
        )}
        {notice && (
          <InstallNotice
            job={notice}
            busy={pending || checking || !canInstall}
            cancel={() => void action(() => Workbench.cancelRuntimeInstall(notice.id))}
            retry={() => install(notice.component)}
            dismiss={() => setDismissed(notice.id)}
          />
        )}
        {info && (
          <>
            <div className="runtime-tools">
              <Toggle size="sm" variant="outline" pressed={filter} disabled={!missing.length} onPressedChange={setIssuesOnly}>
                仅看待处理
              </Toggle>
              <details>
                <summary>
                  <Info />
                  安装与自检说明
                </summary>
                <p>
                  编辑用例、查看历史和调试 HTTP 接口无需安装组件。
                  {info.external
                    ? '点击「安装缺失组件」会补齐全局 Playwright、YAML 基础组件、Midscene 和浏览器与录屏组件。也可以逐项安装。'
                    : '开发环境使用项目 pnpm 依赖和本机 Playwright 缓存。'}
                </p>
                <p>
                  本地自检会加载组件并打开临时浏览器，不使用模型或网站账号。占用空间不含 npm 缓存、系统浏览器和其他浏览器版本。
                </p>
                {isWindows && (
                  <p>Windows 可使用已安装的 Chrome 或 Edge。Windows 10 请先运行「本地自检」，确认当前浏览器能正常启动。</p>
                )}
              </details>
            </div>
            {groups.map((group) => {
              const rows = components.filter((c) => group.ids.includes(c.id) && (!filter || missing.includes(c)))
              if (!rows.length) return null
              return (
                <div key={group.name} className="runtime-items" role="group" aria-label={group.name}>
                  <h3>
                    {group.name}
                    <span>{rows.length}</span>
                  </h3>
                  {rows.map((c) => (
                    <ComponentRow
                      key={c.id}
                      item={c}
                      busy={busy}
                      canInstall={canInstall}
                      active={running && current === c.id}
                      failed={failed === c.id}
                      manual={info.manual}
                      install={() => install(c.id)}
                      chooseNode={node}
                      downloadNode={() => void action(Workbench.openNodeDownload)}
                      verifyBrowser={ready('playwright') ? () => detect(true) : undefined}
                    />
                  ))}
                </div>
              )
            })}
          </>
        )}
      </div>
    </main>
  )
}
