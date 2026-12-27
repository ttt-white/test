import { currentWindow, isMyGo } from 'mygo-runtime'
import examples from '../e2e/examples.json'
import { apiPending, apiPreviewURL, apiSaveIssue, apiWrite, mixedMessage } from './lib/api'
import { appName } from './brand'
import { config } from './config'
import type { CaseFormat } from './lib/caseFiles'
import { testRows } from './lib/data'
import { projectPath } from './lib/projects'
import {
  Workbench,
  type CaseBundle,
  type LaunchRequest,
  type SharedStep,
  type LoginChange,
  type Project,
  type Run,
  type RunPreview,
  type SiteEnvironment,
  type Suite,
  type TestCase,
  type Workspace,
} from './mygo'

export const desktop = isMyGo()
export const previewMessage = '网页预览可编辑本地用例、套件和环境。请运行 pnpm dev，在桌面端执行测试和管理密钥。'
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
    versions: legacy ? [] : (parsed.versions ?? []),
    sharedSteps: legacy ? [] : (parsed.sharedSteps ?? []),
    suites: legacy ? [] : (parsed.suites ?? []),
    environments: legacy ? [] : (parsed.environments ?? []),
    providers: [],
    selected: 'env',
  }
}
export async function saveCase(row: TestCase, login: LoginChange | null) {
  if (row.mode === 'api') {
    const issue = apiSaveIssue(row)
    if (issue || login) throw new Error(issue || '请先移除网站账号')
  } else if (row.api) {
    row = { ...row }
    delete row.api
  }
  if (desktop) return login ? Workbench.saveCaseWithLogin(row, login) : Workbench.saveCase(row)
  if (login || row.hasLogin) throw new Error(previewMessage)
  const data = await library()
  const saved = { ...row, id: row.id || crypto.randomUUID() }
  const old = data.cases.find((c) => c.id === row.id)
  if (old && JSON.stringify(old) !== JSON.stringify(row))
    data.versions = [{ case: old, version: '', at: Date.now() }, ...(data.versions ?? [])]
  data.cases = row.id ? data.cases.map((c) => (c.id === row.id ? saved : c)) : [saved, ...data.cases]
  localStorage.setItem(storageKey, JSON.stringify(data))
  return saved
}
export async function exportCases(format: CaseFormat | 'csv-template' | 'api-template', content: string) {
  if (desktop) return Workbench.exportCases(format, content)
  const mime = format === 'json' ? 'application/json' : 'text/csv'
  const url = URL.createObjectURL(new Blob([content], { type: mime + ';charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download =
    format === 'csv-template'
      ? appName + '-cases-template.csv'
      : format === 'api-template'
        ? appName + '-api-template.csv'
        : appName + '-cases-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
  return true
}

export async function importCases(bundle: CaseBundle, destination: string | null) {
  if (desktop) return Workbench.importCases(bundle, destination === null, destination ?? '')
  const { copyCaseBundle } = await import('./lib/caseFiles')
  const { workspace, firstID } = copyCaseBundle(await library(), bundle, destination)
  try {
    localStorage.setItem(storageKey, JSON.stringify(workspace))
  } catch (e) {
    if (e instanceof DOMException && e.name === 'QuotaExceededError') {
      throw Error('浏览器存储空间不足，请减少导入数量或使用桌面端', { cause: e })
    }
    throw e
  }
  return firstID
}

export async function deleteCase(id: string) {
  if (desktop) return Workbench.deleteCase(id)
  const data = await library()
  data.cases = data.cases.filter((c) => c.id !== id)
  data.versions = (data.versions ?? []).filter((v) => v.case.id !== id)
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
  if (run.browser === 'api') return run.cases[0]?.flow ? '接口动线' : '接口测试'
  return run.browser === 'ego' ? 'ego lite' : run.headless ? (compact ? '无头' : '无头 1920 × 1080') : '可视化'
}
export function runLabel(run: Run) {
  if (run.browser === 'api') return '原生 HTTP · 无模型调用'
  if (run.smoke) return '浏览器自检 · 无模型调用'
  if (run.model) return run.model
  const yaml = run.cases.some((c) => c.mode === 'yaml')
  const script = run.cases.some((c) => c.mode === 'script')
  const label = yaml && script ? '混合脚本' : yaml ? 'YAML' : run.browser === 'ego' ? 'ego lite 脚本' : 'Playwright 脚本'
  return label + ' · 无模型调用'
}

function upsert<T extends { id: string; name: string }>(rows: T[], row: T) {
  const name = row.name.trim()
  if (!name || rows.some((r) => r.id !== row.id && r.name.toLowerCase() === name.toLowerCase()))
    throw new Error('请填写未被使用的名称')
  const item = { ...row, name, id: row.id || crypto.randomUUID() }
  if (row.id && !rows.some((r) => r.id === row.id)) throw new Error('记录已被删除')
  return { item, rows: row.id ? rows.map((r) => (r.id === row.id ? item : r)) : [...rows, item] }
}
export async function saveSuite(row: Suite) {
  if (desktop) return Workbench.saveSuite(row)
  const data = await library()
  if (!row.caseIDs.length || row.caseIDs.some((id) => !data.cases.some((c) => c.id === id))) throw new Error('请检查套件成员')
  if (row.environmentID && !data.environments?.some((e) => e.id === row.environmentID)) throw new Error('环境已不存在')
  const cases = data.cases.filter((c) => row.caseIDs.includes(c.id))
  if (cases.some((c) => c.mode === 'api') && !cases.every((c) => c.mode === 'api')) throw Error(mixedMessage)
  const { item, rows } = upsert(data.suites ?? [], cases.every((c) => c.mode === 'api') ? { ...row, browser: 'api' } : row)
  localStorage.setItem(storageKey, JSON.stringify({ ...data, suites: rows }))
  return item
}
function site(raw: string) {
  if (!/^https?:\/\/[^/?#\\]+\/?$/i.test(raw.trim()) || !URL.canParse(raw))
    throw new Error('站点只能包含 HTTP(S) 协议、主机和可选端口')
  const u = new URL(raw)
  if (u.username || u.password || u.port === '0') throw new Error('请检查站点端口并移除账号密码')
  return u.origin
}
export async function saveEnvironment(row: SiteEnvironment) {
  if (desktop) return Workbench.saveEnvironment(row)
  const data = await library()
  const mappings = row.mappings.map((m) => ({ from: site(m.from), to: site(m.to) }))
  if (!mappings.length || new Set(mappings.map((m) => m.from)).size !== mappings.length)
    throw new Error('请填写站点映射，原站点不能重复')
  const { item, rows } = upsert(data.environments ?? [], { ...row, mappings })
  localStorage.setItem(storageKey, JSON.stringify({ ...data, environments: rows }))
  return item
}
export async function deletePreset(id: string, environment: boolean) {
  if (desktop) return environment ? Workbench.deleteEnvironment(id) : Workbench.deleteSuite(id)
  const data = await library()
  if (environment) {
    const used = data.suites?.find((s) => s.environmentID === id)
    if (used) throw new Error('请先修改套件「' + used.name + '」的默认环境')
    data.environments = (data.environments ?? []).filter((e) => e.id !== id)
  } else data.suites = (data.suites ?? []).filter((s) => s.id !== id)
  localStorage.setItem(storageKey, JSON.stringify(data))
}
// Preview only. Native runs always resolve and validate again inside the service.
export async function previewRun(request: LaunchRequest): Promise<RunPreview> {
  if (desktop) return Workbench.previewRun(request)
  const data = await library()
  const suite = data.suites?.find((s) => s.id === request.suiteID)
  if (suite?.flow || request.flows?.length) throw Error('请在桌面端生成并预览调用动线')
  const env = data.environments?.find((e) => e.id === (request.environmentID || suite?.environmentID))
  const unmapped = new Set<string>()
  const cases = (suite?.caseIDs ?? request.caseIDs ?? []).flatMap((id) => {
    const row = data.cases.find((c) => c.id === id)
    if (!row) throw new Error('有用例已失效，请先编辑套件')
    const source = new URL(row.url).origin
    const target = env?.mappings.find((m) => m.from === source)?.to
    if (env && !target) unmapped.add(source)
    const url = target ? row.url.replace(/^https?:\/\/[^/?#]+/i, () => target) : row.url
    const count = row.data ? testRows(row.data).length : 1
    return Array.from({ length: count }, (_, i) => ({
      id: row.data ? id + '~' + i : id,
      baseID: id,
      name: row.data ? row.name + ' · 数据 ' + (i + 1) : row.name,
      mode: row.mode,
      ...(row.api ? { method: row.api.method, write: apiWrite(row.api.method) } : {}),
      url: row.api ? apiPreviewURL(url, row.api) : url,
      source,
      version: '',
      login: !!row.hasLogin,
      usesAI: row.mode === 'ai',
      changed: false,
      issue: row.api
        ? apiSaveIssue(row) || apiPending(row)
        : target && source !== target && row.hasLogin
          ? '已绑定网站账号，不能跨站点运行'
          : '',
    }))
  })
  const hasAPI = cases.some((c) => c.mode === 'api')
  if (hasAPI && !cases.every((c) => c.mode === 'api')) throw Error(mixedMessage)
  return {
    cases,
    unmapped: [...unmapped],
    suite: suite?.name ?? '',
    environment: env?.name ?? '',
    browser: hasAPI ? 'api' : request.browser || suite?.browser || 'headed',
    workers: Math.min(cases.length, request.workers || suite?.workers || 1),
    model: '',
    previousModel: '',
    previewKey: '',
  }
}
export async function saveShared(row: SharedStep) {
  if (desktop) return Workbench.saveSharedStep(row)
  if (!row.body.trim() || row.body.includes('{{step:')) throw Error('请检查公共步骤内容，不能嵌套引用')
  const data = await library()
  const { item, rows } = upsert(data.sharedSteps ?? [], row)
  localStorage.setItem(storageKey, JSON.stringify({ ...data, sharedSteps: rows }))
  return item
}
export async function deleteShared(id: string) {
  if (desktop) return Workbench.deleteSharedStep(id)
  const data = await library()
  if (data.cases.some((c) => [c.steps, c.script, c.egoScript, c.yaml].some((t) => t.includes('{{step:' + id + '}}'))))
    throw Error('请先移除用例中的引用')
  localStorage.setItem(storageKey, JSON.stringify({ ...data, sharedSteps: data.sharedSteps?.filter((x) => x.id !== id) }))
}
export async function versionList(id: string) {
  if (desktop) return Workbench.caseVersions(id)
  return (await library()).versions?.filter((r) => r.case.id === id) ?? []
}
