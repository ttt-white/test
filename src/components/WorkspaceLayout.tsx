import { shortcutKey } from '@/lib/platform'
import { ManageRuntime } from '@/lib/runtime'
import { desktop } from '@/desktop'
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDashed,
  MonitorCheck,
  PackageOpen,
  PanelRight,
  Play,
  Terminal,
} from 'lucide-react'
import { useContext } from 'react'
import { Button } from './ui/button'
import { IconButton } from './shared'

export function RuntimeIndicator({ missing, checked }: { missing: string[]; checked: boolean }) {
  const manage = useContext(ManageRuntime)
  const title = !desktop
    ? '浏览器预览'
    : !checked
      ? '检测运行环境'
      : missing.length
        ? '待安装 ' + missing.length + ' 项'
        : '环境就绪'
  return (
    <button
      type="button"
      onClick={manage}
      className={'runtime-indicator ' + (checked ? (missing.length ? 'needs-install' : 'is-ready') : '')}
      title={missing.length ? '当前执行配置缺少 ' + missing.join('、') : '管理当前执行配置的运行环境'}
    >
      {missing.length ? <PackageOpen /> : checked ? <CircleCheck /> : <CircleDashed />} {title}
    </button>
  )
}
export function EmptyInspector({
  mode,
  steps,
  headless,
  ego,
  missing,
  checked,
  smoke,
  collapsed,
  toggle,
}: {
  mode: string
  steps: string
  headless: boolean
  ego: boolean
  missing: string[]
  checked: boolean
  smoke: () => void
  collapsed: boolean
  toggle: () => void
}) {
  const manage = useContext(ManageRuntime)
  const browser = ego ? 'ego lite' : headless ? 'Chromium · 无头' : 'Chromium · 可视化'
  return (
    <>
      <aside className="inspector" aria-label="运行检查器">
        <div className="pane-title">
          <PanelRight />
          <h2>运行检查器</h2>
        </div>
        <div className="inspector-content">
          <div className="preflight">
            <h3>执行配置</h3>
            <dl>
              <dt>浏览器</dt>
              <dd>{browser}</dd>
              <dt>执行方式</dt>
              <dd>{mode === 'ai' ? 'AI 操作' : mode === 'yaml' ? 'YAML' : ego ? 'ego lite 脚本' : 'Playwright 脚本'}</dd>
              {headless && (
                <>
                  <dt>视口</dt>
                  <dd>1920 × 1080</dd>
                </>
              )}
            </dl>
            {missing.length > 0 && (
              <div className="missing-runtime">
                <strong>缺少执行组件</strong>
                <p>{missing.join('、')}</p>
                <Button size="sm" onClick={manage}>
                  <PackageOpen /> 管理运行环境
                </Button>
              </div>
            )}
            <Button className="preflight-button" variant="outline" size="sm" onClick={smoke}>
              <MonitorCheck /> 免密钥浏览器自检
            </Button>
          </div>
          <div className="idle-evidence">
            <h3>运行证据</h3>
            <p>运行后选择步骤，查看错误、用例结束截图、录屏和脱敏请求摘要。</p>
          </div>
        </div>
      </aside>
      <section className="execution-panel idle-panel" aria-label="执行结果">
        <div className="pane-title">
          <Terminal />
          <h2>执行步骤</h2>
          <span className="pane-note">等待运行</span>
          <IconButton
            label={collapsed ? '打开执行面板' : '收起执行面板'}
            icon={collapsed ? ChevronUp : ChevronDown}
            onClick={toggle}
          />
        </div>
        {!collapsed && (
          <div className="idle-steps">
            <Play />
            <span>
              {mode === 'ai' && steps.trim()
                ? steps.split(/\r?\n/).filter((s) => s.trim()).length + ' 个操作步骤，运行后在这里查看进度'
                : '选择用例并运行，步骤和耗时会显示在这里'}
            </span>
          </div>
        )}
      </section>
      <footer className="workspace-status">
        <RuntimeIndicator missing={missing} checked={checked} />
        <span>{browser}</span>
        <span className="status-hint">{shortcutKey} S 保存</span>
      </footer>
    </>
  )
}
