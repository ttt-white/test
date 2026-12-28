import { appName } from '@/brand'
import { desktop } from '@/desktop'
import { sections, type Tab } from '@/lib/navigation'
import { shortcutKey } from '@/lib/platform'
import { setTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { CircleArrowDown, CircleHelp, MonitorCheck, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from 'lucide-react'
import { memo, useLayoutEffect, useRef } from 'react'
import { IconButton } from './shared'
import { Button } from './ui/button'

type Props = {
  tab: Tab
  change: (tab: Tab) => void
  count: number
  pending: number
  collapsed: boolean
  toggle: () => void
  search: () => void
  help: () => void
  update: () => void
  updateStatus: string
  smoke: () => void
  busy: boolean
  loaded: boolean
}
export const Navigation = memo(function Navigation({
  tab,
  change,
  count,
  pending,
  collapsed,
  toggle,
  search,
  help,
  update,
  updateStatus,
  smoke,
  busy,
  loaded,
}: Props) {
  const dark = useTheme().resolved === 'dark'
  const navigation = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const nav = navigation.current
    if (nav && nav.scrollHeight > nav.clientHeight) {
      nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
    }
  }, [tab, collapsed])
  const updateLabel =
    updateStatus === 'ready'
      ? '重启更新'
      : updateStatus === 'available'
        ? '有新版本'
        : updateStatus === 'installing'
          ? '正在更新'
          : '检查更新'
  return (
    <aside className="rail">
      <div className="wordmark">
        <img src="/mark.svg" width="28" height="28" alt="" />
        <span>{appName}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={collapsed ? '展开侧栏' : '折叠侧栏'}
          title={collapsed ? '展开侧栏' : '折叠侧栏'}
          onClick={toggle}
        >
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Button>
      </div>
      <Button
        variant="outline"
        className="search-launch"
        aria-keyshortcuts="Meta+K Control+K"
        aria-label="全局搜索"
        title={`全局搜索 (${shortcutKey} K)`}
        disabled={!loaded}
        onClick={search}
      >
        <Search data-icon="inline-start" />
        <span>全局搜索</span>
        <kbd>{shortcutKey} K</kbd>
      </Button>
      <nav aria-label="工作空间" ref={navigation}>
        {sections.map(({ name, items }) => (
          <div key={name} role="group" aria-label={name} className="nav-section">
            <div className="rail-caption">{name}</div>
            {items.map(({ label, icon: Icon, id }) => {
              const total = id === 'tasks' ? count : id === 'drafts' ? pending : 0
              return (
                <Button
                  key={id}
                  variant="ghost"
                  className="nav-link"
                  aria-label={label}
                  title={label}
                  aria-current={tab === id ? 'page' : undefined}
                  onClick={() => change(id)}
                >
                  <Icon data-icon="inline-start" />
                  <span>{label}</span>
                  {total > 0 && <b className="nav-count">{total}</b>}
                </Button>
              )
            })}
          </div>
        ))}
      </nav>
      <div className="rail-foot">
        <Button variant="ghost" className="self-check" aria-label="浏览器自检" disabled={busy} title="浏览器自检" onClick={smoke}>
          <MonitorCheck />
          <span>浏览器自检</span>
        </Button>
        {desktop && (
          <Button
            variant="ghost"
            className="help-btn update-btn"
            aria-label={updateLabel}
            title={updateLabel}
            onClick={update}
            data-notice={updateLabel !== '检查更新' || undefined}
          >
            <CircleArrowDown />
            <span>{updateLabel}</span>
          </Button>
        )}
        <Button variant="ghost" className="help-btn" aria-label="使用帮助" title="使用帮助" onClick={help}>
          <CircleHelp />
          <span>使用帮助</span>
        </Button>
        <div className="rail-bottom">
          <span className={cn('connection', desktop && 'connected')}>{desktop ? '桌面端已连接' : '浏览器预览'}</span>
          <IconButton
            label={dark ? '切换到浅色' : '切换到深色'}
            icon={dark ? Sun : Moon}
            onClick={() => setTheme({ mode: dark ? 'light' : 'dark' })}
          />
        </div>
      </div>
    </aside>
  )
})
