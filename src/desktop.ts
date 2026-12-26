import { currentWindow, isMyGo } from 'mygo-runtime'
import examples from '../e2e/examples.json'
import { config } from './config'
import { projectPath } from './lib/projects'
import { Workbench, type LoginChange, type Project, type Run, type TestCase, type Workspace } from './mygo'

export const desktop = isMyGo()
export const previewMessage = '网页预览仅支持编辑本地用例。请运行 pnpm dev，在桌面端执行测试和管理密钥。'
const storageKey = 'midscene.preview.v1'

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function library(): Promise<Workspace> {
  if (desktop) return Workbench.library()
  const saved = localStorage.getItem(storageKey)
  const parsed: Partial<TestCase>[] | Workspace = saved ? JSON.parse(saved) : examples
  const legacy = Array.isArray(parsed)
  const rows = legacy ? parsed : parsed.cases
  return {
    projects: legacy ? [{ id: 'default', name: '默认项目', parentID: '' }] : parsed.projects,
    cases: rows.map((c) => ({
      id: '',
      name: '',
      url: '',
      steps: '',
      expected: '',
      ...c,
      projectID: legacy ? 'default' : c.projectID || '',
      mode: c.mode || 'ai',
      script: c.script || '',
      egoScript: c.egoScript || '',
      yaml: c.yaml || '',
    })),
    providers: [],
    selected: 'env',
  }
}
export async function saveCase(row: TestCase, login: LoginChange | null) {
  if (desktop) return login ? Workbench.saveCaseWithLogin(row, login) : Workbench.saveCase(row)
  if (login || row.hasLogin) throw new Error(previewMessage)
  const data = await library()
  const saved = { ...row, id: row.id || crypto.randomUUID() }
  data.cases = row.id ? data.cases.map((c) => (c.id === row.id ? saved : c)) : [saved, ...data.cases]
  localStorage.setItem(storageKey, JSON.stringify(data))
  return saved
}
export async function deleteCase(id: string) {
  if (desktop) return Workbench.deleteCase(id)
  const data = await library()
  data.cases = data.cases.filter((c) => c.id !== id)
  localStorage.setItem(storageKey, JSON.stringify(data))
}
export async function saveProject(project: Project, wrapID = '') {
  if (desktop) return Workbench.saveProject(project, wrapID)
  const data = await library()
  const p = { ...project, name: project.name.trim(), id: project.id || crypto.randomUUID() }
  if (!p.name) throw new Error('请填写项目组名称')
  const child = data.projects.find((item) => item.id === wrapID)
  if (child) {
    p.parentID = child.parentID
    child.parentID = p.id
  }
  if (projectPath(data.projects, p.parentID).some((item) => item.id === p.id)) throw new Error('不能移到自身或子组下')
  if (
    data.projects.some(
      (item) => item.id !== p.id && item.parentID === p.parentID && item.name.toLowerCase() === p.name.toLowerCase(),
    )
  )
    throw new Error('同一层级的项目组不能重名')
  if (project.id) data.projects = data.projects.map((item) => (item.id === p.id ? p : item))
  else data.projects.push(p)
  localStorage.setItem(storageKey, JSON.stringify(data))
  return p
}
export async function deleteProject(id: string) {
  if (desktop) return Workbench.deleteProject(id)
  const data = await library()
  if (data.projects.some((p) => p.parentID === id) || data.cases.some((c) => c.projectID === id))
    throw new Error('请先移出组内的用例和子组')
  data.projects = data.projects.filter((p) => p.id !== id)
  localStorage.setItem(storageKey, JSON.stringify(data))
}
export async function moveCases(ids: string[], projectID: string) {
  if (desktop) return Workbench.moveCases(ids, projectID)
  const data = await library()
  for (const c of data.cases) if (ids.includes(c.id)) c.projectID = projectID
  localStorage.setItem(storageKey, JSON.stringify(data))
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
