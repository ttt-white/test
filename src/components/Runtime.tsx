import { desktop, errorText, previewMessage } from '@/desktop'
import type { RuntimeState } from '@/lib/runtime'
import { Workbench } from '@/mygo'
import { ArrowUpRight, CheckCircle2, CircleAlert, Download, FolderOpen, HardDrive, RefreshCw, ScanLine, X } from 'lucide-react'
import { useState } from 'react'
import { Message } from './shared'
import { Button } from './ui/button'
import { Spinner } from './ui/spinner'
import '@/styles/runtime.css'

const states: Record<string, string> = {
  ready: '正常',
  missing: '未安装',
  update: '建议升级',
  incompatible: '自检未通过',
  unknown: '待检测',
}
const size = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MiB'
export default function Runtime({ runtime, onChange }: { runtime: RuntimeState; onChange: () => void }) {
  const { info, message, checking, refresh, job } = runtime
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState('')
  const running = job?.status === 'running'
  const busy = running || checking || pending
  const components = info?.components ?? []
  const ready = (id: string) => components.some((c) => c.id === id && c.status === 'ready')
  const canInstall = ready('node') && ready('npm')
  const missing = components.some((c) => c.installable && c.status !== 'ready')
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
      <div className="runtime-head">
        <div>
          <h2>本机执行组件</h2>
          <p>编辑普通用例、查看历史和调试 HTTP 接口无需安装组件。下载仅在你点击安装后开始。</p>
        </div>
        <div className="runtime-actions">
          <Button size="sm" variant="outline" disabled={!desktop || busy} onClick={() => detect()}>
            {checking ? <Spinner /> : <RefreshCw />} 重新检测
          </Button>
          <Button size="sm" variant="outline" disabled={!desktop || busy} onClick={() => detect(true)}>
            <ScanLine /> 本地自检
          </Button>
          {info?.external && (
            <Button size="sm" disabled={busy || !canInstall || !missing} onClick={() => install('all')}>
              <Download /> 安装缺失组件
            </Button>
          )}
        </div>
      </div>
      {!desktop && <Message error={false}>{previewMessage}</Message>}
      {info && (
        <div className="runtime-summary">
          <span>
            <HardDrive /> 已检测到的外置组件约 <strong>{size(components.reduce((total, c) => total + c.size, 0))}</strong>
          </span>
          <p>
            {info.external
              ? '安装缺失组件会补齐全局 Playwright、YAML 基础组件、Midscene、Chromium、Headless Shell 和录屏组件。只使用部分功能时，可在下方逐项安装。'
              : '开发环境使用项目 pnpm 依赖，浏览器使用本机 Playwright 缓存。'}
          </p>
          <p>
            统计已识别的工具、工作台组件和匹配的浏览器缓存，不含 npm 缓存、系统 Chrome
            和其他浏览器版本。自检仅打开临时浏览器，不使用模型或网站账号。
          </p>
        </div>
      )}
      {job?.id && (
        <div className="install-progress" role="status">
          <div>
            <strong>{job.stage}</strong>
            {running && (
              <Button
                size="xs"
                variant="outline"
                disabled={pending}
                onClick={() => void action(() => Workbench.cancelRuntimeInstall(job.id))}
              >
                <X /> 取消安装
              </Button>
            )}
            {['failed', 'canceled'].includes(job.status) && (
              <Button size="xs" disabled={busy || !canInstall} onClick={() => install(job.component)}>
                重试
              </Button>
            )}
          </div>
          {running && (
            <div>
              <progress aria-label="组件安装进度" value={job.progress} max={100} />
              <span>{job.progress}%</span>
            </div>
          )}
          {job.error && <span className="runtime-warning">{job.error}</span>}
        </div>
      )}
      {problem && <Message onClose={() => setProblem('')}>{problem}</Message>}
      {message && <p role="status">{message}</p>}
      {desktop && checking && !info && (
        <div className="loading">
          <Spinner /> 检测本机组件
        </div>
      )}
      <div className="runtime-items">
        {components.map((c) => {
          const ok = c.status === 'ready'
          const optional = ['ego', 'chrome', 'system-ffmpeg', 'ffmpeg', 'chromium-headless-shell'].includes(c.id)
          return (
            <section key={c.id} aria-label={c.name}>
              <div className="runtime-item">
                <h3>
                  {c.name} <code>{c.version}</code>
                </h3>
                <span className={ok ? 'runtime-ok' : optional ? '' : 'runtime-warning'}>
                  {ok ? <CheckCircle2 /> : <CircleAlert />}
                  {!ok && optional ? '可选 · ' : ''}
                  {states[c.status]}
                </span>
                {c.size > 0 && <small>{size(c.size)}</small>}
              </div>
              <div className="runtime-detail">
                <p>{c.message}</p>
                {c.path && <code title={c.path}>{c.path}</code>}
              </div>
              <div className="runtime-actions">
                {c.id === 'node' && (
                  <>
                    <Button variant="outline" size="xs" disabled={busy} onClick={() => node(false)}>
                      <FolderOpen /> 选择 Node
                    </Button>
                    {info?.manual && (
                      <Button variant="outline" size="xs" disabled={busy} onClick={() => node(true)}>
                        恢复自动查找
                      </Button>
                    )}
                    <Button variant={ok ? 'ghost' : 'default'} size="xs" onClick={() => void action(Workbench.openNodeDownload)}>
                      官方下载 <ArrowUpRight />
                    </Button>
                  </>
                )}
                {c.installable && (!ok || ['playwright', 'base', 'midscene'].includes(c.id)) && (
                  <Button
                    size="xs"
                    variant={ok ? 'outline' : 'default'}
                    disabled={busy || !canInstall}
                    onClick={() => install(c.id)}
                  >
                    {c.status === 'update' ? '升级' : ok || c.status === 'incompatible' ? '修复' : '安装'} {c.name}
                  </Button>
                )}
                {c.id === 'chrome' && ok && (
                  <Button size="xs" variant="outline" disabled={busy || !ready('playwright')} onClick={() => detect(true)}>
                    验证可用性
                  </Button>
                )}
              </div>
              {['system-ffmpeg', 'ego'].includes(c.id) && (
                <details>
                  <summary>{c.id === 'ego' ? '配置说明' : '安装说明'}</summary>
                  {c.id === 'ego'
                    ? '在 ego lite 设置里启用 CLI，确认 ego-browser 位于系统 PATH、~/.local/bin 或 Homebrew 的 bin 目录，然后重新检测。'
                    : '可通过 Homebrew 安装 ffmpeg，完成后重新检测。没有转码工具时保留原始 WebM 录屏。'}
                </details>
              )}
            </section>
          )
        })}
      </div>
    </main>
  )
}
