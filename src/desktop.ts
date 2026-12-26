import { currentWindow, isMyGo } from 'mygo-runtime'
import examples from '../e2e/examples.json'
import { config } from './config'
import { Workbench, type Run, type TestCase, type Workspace } from './mygo'

export const desktop = isMyGo()
export const previewMessage = '网页预览仅支持编辑本地用例。请运行 pnpm dev，在桌面端执行测试和管理密钥。'
const storageKey = 'midscene.preview.v1'

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function library(): Promise<Workspace> {
  if (desktop) return Workbench.library()
  const saved = localStorage.getItem(storageKey)
  const rows: Partial<TestCase>[] = saved ? JSON.parse(saved) : examples
  return {
    cases: rows.map((c) => ({
      id: '',
      name: '',
      url: '',
      steps: '',
      expected: '',
      ...c,
      mode: c.mode || 'ai',
      script: c.script || '',
      egoScript: c.egoScript || '',
      yaml: c.yaml || '',
    })),
    providers: [],
    selected: 'env',
  }
}
export async function saveCase(row: TestCase) {
  if (desktop) return Workbench.saveCase(row)
  const data = await library()
  const saved = { ...row, id: row.id || crypto.randomUUID() }
  localStorage.setItem(
    storageKey,
    JSON.stringify(row.id ? data.cases.map((c) => (c.id === row.id ? saved : c)) : [saved, ...data.cases]),
  )
  return saved
}
export async function deleteCase(id: string) {
  if (desktop) return Workbench.deleteCase(id)
  const data = await library()
  localStorage.setItem(storageKey, JSON.stringify(data.cases.filter((c) => c.id !== id)))
}
export function setWindowTitle() {
  if (desktop) void currentWindow.setTitle(config.title).catch(() => {})
}
export function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
export function timeText(ms: number) {
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false })
}
export function dateText(ms: number) {
  return new Date(ms).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' ' + timeText(ms)
}
export function duration(ms: number) {
  return ms < 1000 ? `${Math.max(0, ms)} ms` : `${(ms / 1000).toFixed(1)} 秒`
}
export function running(status?: string) {
  return status === 'running' || status === 'stopping'
}
export const defaultEnv = {
  name: 'deepseek-flash',
  protocol: 'openai-chat',
  family: 'deepseek',
  baseURL: 'https://api.deepseek.com',
  ready: false,
  message: '',
}

export function browserLabel(run: Run, compact = false) {
  return run.browser === 'ego' ? 'ego lite' : run.headless ? (compact ? '无头' : '无头 1920 × 1080') : '可视化'
}
export function runLabel(run: Run) {
  if (run.smoke) return '浏览器自检 · 无模型调用'
  if (run.model) return run.model
  const yaml = run.cases.some((c) => c.mode === 'yaml')
  const script = run.cases.some((c) => c.mode === 'script')
  const label = yaml && script ? '混合脚本' : yaml ? 'YAML' : run.browser === 'ego' ? 'ego lite 脚本' : 'Playwright 脚本'
  return label + ' · 无模型调用'
}
