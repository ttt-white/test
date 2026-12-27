import { credentialStore } from '@/lib/platform'
import { memo } from 'react'
import { Cpu, EyeOff, Globe, Monitor, MonitorCheck, Network, Play, RefreshCw, Square } from 'lucide-react'
import { tabLabels, type Tab } from '@/lib/navigation'
import { cn } from '@/lib/utils'
import type { useRunLauncher } from '@/lib/useRunLauncher'
import { desktop } from '@/desktop'
import { Workbench, type Run, type Workspace, type EnvInfo } from '@/mygo'
import { WorkerInput } from './Cases'
import { Picker, Segment } from './shared'
import { Button } from './ui/button'
import { Spinner } from './ui/spinner'

const apiViews = [
  { value: 'flow', label: '调用动线' },
  { value: 'requests', label: '独立接口' },
]
const modes = [
  { value: 'headed', label: '可视化', icon: Monitor },
  { value: 'headless', label: '无头', icon: EyeOff },
  { value: 'ego', label: 'ego lite', icon: Globe },
]

type Props = {
  tab: Tab
  apiView: string
  setAPIView: (view: string) => void
  lib: Workspace
  env: EnvInfo
  config: ReturnType<typeof useRunLauncher>['toolbar']
  browser: string
  setBrowser: (value: string) => void
  loaded: boolean
  active: Run | null
  limit: number
  chooseModel: (ref: string) => void
  refreshHistory: () => void
  showError: (e: unknown) => void
}
export const WorkbenchToolbar = memo(function WorkbenchToolbar({
  tab,
  apiView,
  setAPIView,
  lib,
  env,
  config,
  browser,
  setBrowser,
  loaded,
  active,
  limit,
  chooseModel,
  refreshHistory,
  showError,
}: Props) {
  const {
    webEnvironment,
    setWebEnvironment,
    run,
    busy,
    workers,
    setConcurrency,
    runLabel,
    canRun,
    egoSpaces,
    scriptsOnly,
    engine,
    hasExample,
  } = config
  const ego = browser === 'ego'
  const apiOnly = tab === 'api'
  const casePage = apiOnly || tab === 'cases'
  const flowPage = apiOnly && apiView === 'flow'
  const modelOptions = [
    { value: 'env', label: env.ready ? `环境变量 · ${env.name}` : '环境变量' },
    ...lib.providers.flatMap((p) => p.models.map((m) => ({ value: `${p.id}:${m.id}`, label: `${p.name} · ${m.id}` }))),
  ]
  const runButton = (
    <Button className="run-button" onClick={run} disabled={busy || !loaded || !canRun}>
      {busy ? <Spinner /> : <Play fill="currentColor" data-icon="inline-start" />}
      {busy ? '启动中' : runLabel}
    </Button>
  )
  return (
    <>
      <header className={cn('toolbar', tab === 'cases' && 'test-toolbar')}>
        <h1>{tabLabels.get(tab)}</h1>
        <div className="tools">
          {tab === 'cases' && (
            <>
              <div className="env-picker">
                <Picker
                  label="运行环境映射"
                  icon={Network}
                  options={[
                    { value: 'original', label: '用例原址' },
                    ...(lib.environments ?? []).map((e) => ({ value: e.id, label: e.name })),
                  ]}
                  value={webEnvironment}
                  onChange={setWebEnvironment}
                  disabled={busy}
                />
              </div>
              <div className="model-picker">
                {scriptsOnly ? (
                  <span className="model-free">
                    <MonitorCheck />
                    免模型
                  </span>
                ) : (
                  <Picker
                    label="运行模型"
                    icon={Cpu}
                    options={modelOptions}
                    value={lib.selected}
                    onChange={(ref) => void chooseModel(ref)}
                    disabled={busy}
                    extra={
                      lib.selected === 'env' && !env.ready ? <span className="unconfigured" title="尚未配置密钥" /> : undefined
                    }
                  />
                )}
              </div>
              <Segment label="浏览器模式" options={modes} value={browser} disabled={busy} onChange={setBrowser} />
              <WorkerInput key={engine} workers={workers} onWorkers={setConcurrency} busy={busy} />
            </>
          )}
          {apiOnly && <Segment label="接口视图" options={apiViews} value={apiView} onChange={setAPIView} />}
          {tab === 'history' && (
            <Button variant="outline" disabled={!desktop} onClick={refreshHistory}>
              <RefreshCw data-icon="inline-start" />
              刷新
            </Button>
          )}
          {casePage && active && (
            <Button
              title="停止当前结果区的批次"
              variant="destructive"
              className="stop-current"
              aria-label="停止运行"
              disabled={active.status === 'stopping'}
              onClick={() => void Workbench.stopRun(active.id).catch(showError)}
            >
              <Square fill="currentColor" />
              <span>{active.status === 'stopping' ? '停止中' : '停止运行'}</span>
            </Button>
          )}
          {casePage && !flowPage && runButton}
          {tab === 'tasks' && <span className="config-hint">全局上限 {limit} 条 · 在运行设置中调整</span>}
          {tab === 'models' && !busy && <span className="config-hint">密钥保存在本机{credentialStore}</span>}
        </div>
      </header>
      {ego && tab === 'cases' && (
        <div className="ego-note">
          <Globe />
          <span>
            {egoSpaces > 1 ? (
              <strong>ego lite · {egoSpaces} 个独立空间并行。 </strong>
            ) : Math.min(workers, limit) === 1 ? (
              '当前为顺序执行，可在顶部工具栏切换为并行。 '
            ) : (
              `勾选多条用例后，最多 ${Math.min(workers, limit)} 个独立空间并行。 `
            )}
            {hasExample && !active?.smoke
              ? '内置 TodoMVC 示例各用一份临时待办列表。其他同站点用例可能共享登录状态和数据。'
              : '不同空间访问同一站点时，仍可能共享登录状态和数据。'}
          </span>
        </div>
      )}
    </>
  )
})
