import { dateText, desktop, previewMessage } from '@/desktop'
import { workerLimit } from '@/lib/concurrency'
import { projectOptions, projectPath } from '@/lib/projects'
import {
  Workbench,
  type AgentSettings,
  type AuditEntry,
  type ProjectGrant,
  type Setup,
  type TaskBoard,
  type Workspace,
} from '@/mygo'
import { Cable, Check, Clipboard, History, RefreshCw, Save, ShieldCheck, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Message, Picker, Segment } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const permissions = [
  ['descendants', '含子组'],
  ['read', '查询'],
  ['run', '执行'],
  ['draft', '草稿'],
  ['paid', '付费 AI'],
  ['login', '网站账号'],
  ['script', '脚本'],
  ['ego', 'ego lite'],
  ['screenshot', '截图'],
] as const
const platforms = [
  { value: 'codex', label: 'Codex' },
  { value: 'claude', label: 'Claude Code' },
  { value: 'mcp', label: '通用 MCP' },
  { value: 'cli', label: 'CLI' },
]
function initialGrant(projectId: string): ProjectGrant {
  return {
    projectId,
    descendants: true,
    read: true,
    run: false,
    draft: false,
    paid: false,
    login: false,
    script: false,
    ego: false,
    screenshot: false,
  }
}
function SetupPanel({ onError }: { onError: (e: unknown) => void }) {
  const [setup, setSetup] = useState<Setup>()
  const [platform, setPlatform] = useState<keyof Setup>('codex')
  const [message, setMessage] = useState('')
  const [testing, setTesting] = useState(false)
  const [copied, setCopied] = useState('')
  const code = setup?.[platform] ?? ''
  useEffect(() => {
    if (desktop) void Workbench.setup().then(setSetup).catch(onError)
  }, [onError])
  async function test() {
    setTesting(true)
    setMessage('')
    try {
      setMessage(await Workbench.checkMCP())
    } catch (e) {
      onError(e)
    } finally {
      setTesting(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(platform)
      window.setTimeout(() => setCopied(''), 1800)
    } catch {
      onError('剪贴板不可用，请选中下方命令手动复制')
    }
  }
  return (
    <section className="surface console-section">
      <div className="console-heading">
        <h2>
          <Cable />
          连接 Agent
        </h2>
        <Button size="sm" variant="outline" disabled={!desktop || testing} onClick={() => void test()}>
          {testing ? <Spinner /> : <Unplug />}检测 MCP 连接
        </Button>
      </div>
      <div className="console-controls">
        <Segment label="接入方式" value={platform} options={platforms} onChange={(value) => setPlatform(value as keyof Setup)} />
        <Button size="sm" variant="ghost" onClick={() => void copy()} disabled={!code}>
          {copied === platform ? <Check /> : <Clipboard />}
          {copied === platform ? '已复制' : '复制配置'}
        </Button>
      </div>
      <pre className="setup-code" tabIndex={0}>
        {code || (!desktop ? previewMessage : '正在读取接入配置…')}
      </pre>
      <p className="console-hint">
        {platform === 'cli'
          ? '在终端运行环境检查。查询和执行前，请开启接入并保存项目授权。'
          : platform === 'mcp'
            ? '将配置合并到客户端的 MCP 设置，保留已有服务。'
            : '复制后在终端运行，再到客户端确认工具列表。工作台不会改写客户端配置。'}{' '}
        检测仅执行握手、列出工具和查询环境。
      </p>
      {message && <Message error={false}>{message}</Message>}
    </section>
  )
}

function Audit({ lib, onError }: { lib: Workspace; onError: (e: unknown) => void }) {
  const [rows, setRows] = useState<AuditEntry[]>([])
  useEffect(() => {
    if (!desktop) return
    let canceled = false
    const load = () =>
      void Workbench.audit()
        .then((data) => {
          if (!canceled) setRows(data)
        })
        .catch(onError)
    load()
    const timer = setInterval(load, 4000)
    return () => {
      canceled = true
      clearInterval(timer)
    }
  }, [onError])
  return (
    <section className="surface console-section">
      <div className="console-heading">
        <h2>
          <History />
          调用审计 <span className="total-count">{rows.length}</span>
        </h2>
        <Button variant="ghost" size="sm" disabled={!desktop} onClick={() => void Workbench.audit().then(setRows).catch(onError)}>
          <RefreshCw />
          刷新
        </Button>
      </div>
      {!rows.length ? (
        <p className="console-hint">尚无调用记录。这里只保留最近 500 次调用的时间、来源、操作、项目和结果。</p>
      ) : (
        <div className="data-scroll audit-list">
          <table className="data-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>来源</th>
                <th>操作</th>
                <th>项目组</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.at + '-' + i}>
                  <td>{dateText(row.at)}</td>
                  <td>{row.source.toUpperCase()}</td>
                  <td>
                    <code>{row.operation}</code>
                  </td>
                  <td>
                    {row.projects.map((id) => lib.projects.find((p) => p.id === id)?.name ?? '已删除项目').join('、') || '—'}
                  </td>
                  <td className={row.outcome === '通过' ? 'console-positive' : 'console-negative'}>{row.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

interface Props {
  library: Workspace
  board: TaskBoard
  onError: (e: unknown) => void
  onNotice: (message: string) => void
  refresh: () => Promise<Workspace>
}
export default function AgentAccess({ library: lib, board, onError, onNotice, refresh }: Props) {
  const stored = lib.agent
  const defaults: AgentSettings = {
    enabled: stored?.enabled ?? false,
    grants: stored?.grants ?? [],
    workers: stored?.workers || board.limit,
  }
  const [edit, setEdit] = useState<AgentSettings | null>(null)
  const [workers, setWorkers] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const settings = edit ?? defaults
  const n = workerLimit(workers ?? String(settings.workers))
  const dirty = !!edit || workers !== null
  const options = projectOptions(lib.projects)
  function update(id: string, rule: ProjectGrant | null) {
    const grants = settings.grants.filter((r) => r.projectId !== id)
    if (rule) grants.push(rule)
    setEdit({ ...settings, grants })
  }
  async function save() {
    if (!n || !desktop) return
    setSaving(true)
    try {
      await Workbench.configure({ ...settings, workers: n })
      await refresh()
      setEdit(null)
      setWorkers(null)
      onNotice('已保存授权与全局并行数')
    } catch (e) {
      onError(e)
    } finally {
      setSaving(false)
    }
  }
  return (
    <main className="console-page">
      <section className="surface console-section">
        <div className="console-heading">
          <h2>
            <ShieldCheck />
            本机服务 <span className={desktop ? 'service-on' : 'service-off'}>{desktop ? '已连接' : '网页预览'}</span>
          </h2>
          <div className="console-actions">
            {dirty && (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setEdit(null)
                  setWorkers(null)
                }}
              >
                撤销更改
              </Button>
            )}
            <Button size="sm" disabled={!desktop || !n || saving || !dirty} onClick={() => void save()}>
              {saving ? <Spinner /> : <Save />}保存设置
            </Button>
          </div>
        </div>
        <div className="access-settings">
          <label>
            <Checkbox
              aria-label="开启 Agent 接入"
              checked={settings.enabled}
              disabled={!desktop || saving}
              onCheckedChange={(enabled) => setEdit({ ...settings, enabled })}
            />
            开启 Agent 接入
          </label>
          <label>
            全局并行数
            <Input
              type="number"
              min={1}
              step={1}
              aria-label="全局并行数"
              aria-invalid={!n}
              disabled={!desktop || saving}
              value={workers ?? String(settings.workers)}
              onChange={(e) => setWorkers(e.target.value)}
            />
          </label>
          <span>
            连接 <b>{board.connections}</b>
          </span>
          <span>
            活动批次 <b>{board.active.length}</b>
          </span>
          <span>
            占用{' '}
            <b>
              {board.used} / {board.limit}
            </b>
          </span>
        </div>
        <p className="console-hint">
          全局并行数由桌面端、CLI 和 MCP 共享。关闭接入后，已提交任务继续运行，可在任务中心停止。连接数包含桌面端。
        </p>
        <div className="rules-heading">
          <h3>项目授权</h3>
          <span>{dirty ? '更改尚未保存' : defaults.enabled ? '按项目授权访问' : 'Agent 接入已关闭'}</span>
        </div>
        <div className="data-scroll">
          <table className="data-table grant-table">
            <thead>
              <tr>
                <th>项目组</th>
                <th>授权方式</th>
                {permissions.map(([key, title]) => (
                  <th key={key}>{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {options.map(({ value: id, label }) => {
                const explicit = settings.grants.find((g) => g.projectId === id)
                const parent = projectPath(lib.projects, id)
                  .slice(0, -1)
                  .reverse()
                  .map((p) => settings.grants.find((g) => g.projectId === p.id && g.descendants))
                  .find(Boolean)
                const rule = explicit ?? parent
                return (
                  <tr key={id}>
                    <td title={label}>{label}</td>
                    <td>
                      <Picker
                        label={label + '授权方式'}
                        options={[
                          { value: 'inherit', label: parent ? '继承上级' : '未授权' },
                          { value: 'allow', label: '自定义' },
                        ]}
                        value={explicit ? 'allow' : 'inherit'}
                        disabled={!desktop || saving}
                        onChange={(value) => update(id, value === 'inherit' ? null : initialGrant(id))}
                      />
                    </td>
                    {permissions.map(([key, title]) => (
                      <td key={key} data-label={title}>
                        <Checkbox
                          aria-label={label + ' · ' + title}
                          disabled={
                            !desktop || !explicit || saving || (!explicit.read && key !== 'read' && key !== 'descendants')
                          }
                          checked={!!rule?.[key] && (key === 'read' || key === 'descendants' || rule.read)}
                          onCheckedChange={(value) => {
                            if (explicit) update(id, { ...explicit, [key]: value })
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!options.length && <p className="console-hint">请先创建项目组。未分组的用例无法授权给 Agent。</p>}
        <p className="console-hint">
          选择「自定义」默认仅允许查询。子组可单独配置，关闭查询可阻止继承。脚本权限含 Playwright、ego lite 和 YAML 中的
          JavaScript。仅向可信 Agent 授权，截图可能包含页面隐私，AI 调用可能产生费用。
        </p>
      </section>
      <SetupPanel onError={onError} />
      <Audit lib={lib} onError={onError} />
    </main>
  )
}
