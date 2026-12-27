import { parseYaml } from '../../e2e/yaml.ts'
import type {
  APIAssertion,
  APIParam,
  APIRequest,
  CaseBundle,
  Dataset,
  Project,
  SharedStep,
  TestCase,
  Workspace,
} from '../mygo.ts'
import { apiSaveIssue, syncPaths } from './api.ts'
import { caseCSVLines, readCaseCSV } from './caseCsv.ts'
import { testRows } from './data.ts'

export const caseFileLimit = 32 * 1024 * 1024
const version = 'midscene-workbench-cases/1'
const reviewVersion = 'midscene-workbench-review/1'
export type CaseFormat = 'json' | 'csv' | 'git'

type Fields<T> = Partial<Record<keyof T, unknown>>
function record<T>(value: unknown): Fields<T> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('应为 JSON 对象')
  return value as Fields<T>
}
function list(value: unknown = []): unknown[] {
  if (!Array.isArray(value)) throw Error('应为 JSON 数组')
  return value
}
function str(value: unknown = ''): string {
  if (typeof value !== 'string') throw Error('文本字段的格式有误')
  return value
}
function flag(value: unknown = false): boolean {
  if (typeof value !== 'boolean') throw Error('开关字段应为布尔值')
  return value
}
function identifier(value: unknown) {
  const id = str(value)
  if (!id.trim()) throw Error('标识不能为空')
  return id
}

// Only carry case fields. Local account flags, credentials, debug responses
// and arbitrary extra JSON properties have no place in a portable file.
function readAPI(value: unknown, url: string): APIRequest {
  const a = record<APIRequest>(value)
  const auth = str(a.auth) || 'none'
  if (!['none', 'bearer', 'apiKey', 'pending'].includes(auth)) throw Error('未知的接口认证方式')
  const timeoutMs = a.timeoutMs === undefined ? 30000 : a.timeoutMs
  if (typeof timeoutMs !== 'number') throw Error('接口超时时间应为数字')
  const paths = new Set<string>()
  const params = list(a.params).map((value) => {
    const p = record<APIParam>(value)
    const location = str(p.in),
      name = str(p.name)
    if (!['path', 'header', 'query'].includes(location)) throw Error('未知的接口参数类型')
    if (location === 'path') {
      if (flag(p.disabled) || paths.has(name) || !url.split('?')[0]!.includes('{' + name + '}'))
        throw Error('请检查路径参数及占位符')
      paths.add(name)
    }
    return {
      in: location,
      name,
      value: str(p.value),
      ...(flag(p.required) || location === 'path' ? { required: true } : {}),
      ...(flag(p.disabled) ? { disabled: true } : {}),
    }
  })
  const assertions = list(a.assertions).map((value) => {
    const c = record<APIAssertion>(value)
    const kind = str(c.kind)
    if (!['status', 'exists', 'equals', 'time', 'range', 'contains', 'type', 'length', 'matches', 'header'].includes(kind))
      throw Error('未知的接口断言类型')
    return { kind, path: str(c.path), value: str(c.value), ...(flag(c.disabled) ? { disabled: true } : {}) }
  })
  const requiredFields = list(a.requiredFields).map((field) => str(field))
  return syncPaths(
    {
      method: str(a.method),
      ...(str(a.contract) ? { contract: str(a.contract), checkContract: flag(a.checkContract) } : {}),
      ...(str(a.document) ? { document: str(a.document) } : {}),
      ...(flag(a.dataDriven) ? { dataDriven: true } : {}),
      auth,
      authHeader: str(a.authHeader),
      body: str(a.body),
      ...(str(a.bodyKind)
        ? {
            bodyKind: str(a.bodyKind),
            form: list(a.form).map((value) => {
              const p = record<NonNullable<APIRequest['form']>[number]>(value)
              return {
                name: str(p.name),
                value: flag(p.file) ? '' : str(p.value),
                required: flag(p.required),
                disabled: flag(p.disabled),
                file: flag(p.file),
              }
            }),
          }
        : {}),
      timeoutMs,
      params,
      assertions,
      ...(flag(a.bodyRequired) ? { bodyRequired: true } : {}),
      ...(requiredFields.length ? { requiredFields } : {}),
    },
    url,
  )
}

function readCase(value: unknown, index: number): TestCase {
  const row = record<TestCase>(value)
  const c: TestCase = {
    id: row.id === undefined ? 'case-' + (index + 1) : identifier(row.id),
    name: str(row.name).trim(),
    url: str(row.url).trim(),
    mode: str(row.mode).trim().toLowerCase() || 'ai',
    steps: str(row.steps).trim(),
    expected: str(row.expected).trim(),
    script: str(row.script),
    egoScript: str(row.egoScript),
    yaml: str(row.yaml),
  }
  if (!c.name) throw Error('请填写用例名称')
  if (str(row.tags)) c.tags = str(row.tags)
  if (str(row.owner)) c.owner = str(row.owner)
  if (str(row.priority)) c.priority = str(row.priority)
  if (str(row.datasetID)) c.datasetID = identifier(row.datasetID)
  if (str(row.projectID)) c.projectID = str(row.projectID)
  if (str(row.data)) {
    c.data = str(row.data)
    testRows(c.data)
    if (new TextEncoder().encode(c.data).length > 512 * 1024) throw Error('测试数据不能超过 512 KB')
  }
  switch (c.mode) {
    case 'ai':
      if (!c.steps || !c.expected) throw Error('请填写操作步骤和预期结果')
      break
    case 'script':
      if (!c.script.trim() && !c.egoScript.trim()) throw Error('请填写 Playwright 或 ego lite 脚本')
      break
    case 'yaml': {
      const url = parseYaml(c.yaml).url
      if (url && c.url && url !== c.url) throw Error('YAML 目标与入口网址不一致')
      c.url = url || c.url
      break
    }
    case 'api': {
      c.api = readAPI(row.api, c.url)
      const issue = apiSaveIssue(c)
      if (issue) throw Error(issue)
      break
    }
    default:
      throw Error('执行模式应为 ai、script、yaml 或 api')
  }
  if (!/^https?:\/\/[^/?#\\\s]+/i.test(c.url) || !URL.canParse(c.url) || new URL(c.url).username || new URL(c.url).password) {
    throw Error('请填写不含账号密码的完整 HTTP(S) 目标网址')
  }
  return c
}

function readStep(value: unknown): SharedStep {
  const step = record<SharedStep>(value)
  const id = identifier(step.id),
    name = str(step.name).trim(),
    kind = str(step.kind),
    body = str(step.body)
  if (!/^[\w-]+$/.test(id) || !name || !body.trim() || body.includes('{{step:') || !['ai', 'script', 'ego'].includes(kind)) {
    throw Error('公共步骤的类型、标识、名称或内容无效')
  }
  return { id, name, kind, body }
}

function byID<T extends { id: string }>(items: T[]) {
  const index = new Map(items.map((item) => [item.id, item]))
  if (index.size !== items.length) throw Error('文件中存在重复标识')
  return index
}

const stepFields = { steps: 'ai', script: 'script', egoScript: 'ego', yaml: 'ai' } as const
const bodyKeys = Object.keys(stepFields) as (keyof typeof stepFields)[]
// A case may contain saved code in more than one editor.
function caseStepIDs(c: TestCase, steps: Map<string, SharedStep>) {
  const refs = new Set<string>()
  for (const key of bodyKeys) {
    for (const [, id] of c[key].matchAll(/\{\{step:(?:([\w-]+)\}\})?/g)) {
      if (!id || steps.get(id)?.kind !== stepFields[key]) throw Error('用例「' + c.name + '」的公共步骤缺失或类型不匹配')
      refs.add(id)
    }
  }
  return refs
}

// Include only the ancestor chain and shared definitions for this selection.
export function selectCaseBundle(source: CaseBundle, cases: TestCase[]): CaseBundle {
  const groups = byID(source.projects),
    steps = byID(source.sharedSteps)
  const datasets = byID(source.datasets ?? []),
    datasetIDs = new Set<string>()
  const groupIDs = new Set<string>(),
    stepIDs = new Set<string>()
  for (const [i, c] of cases.entries()) {
    if (c.datasetID) {
      if (!c.data || datasets.get(c.datasetID)?.data !== c.data)
        throw Error('用例「' + c.name + '」引用的共享数据集缺失或与数据快照不一致')
      datasetIDs.add(c.datasetID)
    }
    const seen = new Set<string>()
    for (let id = c.projectID; id;) {
      const project = groups.get(id)
      if (!project || seen.has(id) || seen.size >= 128) throw Error('第 ' + (i + 1) + ' 条用例的项目层级无效')
      seen.add(id)
      groupIDs.add(id)
      id = project.parentID
    }
    for (const id of caseStepIDs(c, steps)) stepIDs.add(id)
  }
  return {
    cases,
    projects: source.projects.filter((p) => groupIDs.has(p.id)),
    ...(datasetIDs.size ? { datasets: source.datasets!.filter((d) => datasetIDs.has(d.id)) } : {}),
    sharedSteps: source.sharedSteps.filter((s) => stepIDs.has(s.id)),
  }
}

function normalize(input: Fields<CaseBundle>): CaseBundle {
  const groupNames = new Set<string>()
  const projects = list(input.projects).map((value): Project => {
    const p = record<Project>(value)
    const name = str(p.name).trim()
    if (!name) throw Error('项目组名称不能为空')
    const parentID = str(p.parentID)
    const key = JSON.stringify([parentID, name.toLowerCase()])
    if (groupNames.has(key)) throw Error('同一层级的项目组不能重名')
    groupNames.add(key)
    return { id: identifier(p.id), name, parentID }
  })
  const datasets = list(input.datasets).map((value): Dataset => {
    const item = record<Dataset>(value),
      name = str(item.name).trim(),
      data = str(item.data)
    if (!name || testRows(data).length > 10000 || new TextEncoder().encode(data).length > 512 * 1024)
      throw Error('共享数据集名称或内容无效')
    return { id: identifier(item.id), name, data }
  })
  const sharedSteps = list(input.sharedSteps).map(readStep)
  const cases = list(input.cases).map((row, i) => {
    try {
      return readCase(row, i)
    } catch (e) {
      throw Error('第 ' + (i + 1) + ' 条用例 · ' + (e as Error).message, { cause: e })
    }
  })
  if (!cases.length) throw Error('文件中没有测试用例')
  byID(cases)
  return selectCaseBundle({ projects, cases, sharedSteps, datasets }, cases)
}

// Keep definitions sorted independently of tree expansion, selection and file
// order. Never parse API JSON numbers or change request whitespace for a diff.
function reviewFile(bundle: CaseBundle) {
  const sorted = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const lines = (text: string) => (text ? text.split('\n') : [])
  const data = (source: string) => testRows(source)
  return (
    JSON.stringify(
      {
        format: reviewVersion,
        projects: sorted(bundle.projects),
        sharedSteps: sorted(bundle.sharedSteps).map((step) => ({ ...step, body: lines(step.body) })),
        datasets: sorted(bundle.datasets ?? []).map((row) => ({ ...row, data: data(row.data) })),
        cases: sorted(bundle.cases).map((row) => {
          const item: Record<string, unknown> = { ...row }
          for (const key of [...bodyKeys, 'expected'] as const) item[key] = lines(row[key])
          if (row.api) item['api'] = { ...row.api, body: lines(row.api.body) }
          if (row.datasetID) delete item['data']
          else if (row.data) item['data'] = data(row.data)
          return item
        }),
      },
      null,
      2,
    ) + '\n'
  )
}
function readReview(data: Fields<CaseBundle>) {
  function join(value: unknown) {
    return list(value)
      .map((v) => str(v))
      .join('\n')
  }
  const datasets = list(data.datasets).map((value) => {
    const row = record<Dataset>(value)
    return { id: identifier(row.id), name: str(row.name), data: JSON.stringify(list(row.data)) }
  })
  const links = byID(datasets)
  const sharedSteps = list(data.sharedSteps).map((value) => {
    const row = record<SharedStep>(value)
    return { ...row, body: join(row.body) }
  })
  let remaining = caseFileLimit
  const cases = list(data.cases).map((value) => {
    const row = record<TestCase>(value)
    const result = { ...row }
    for (const key of [...bodyKeys, 'expected'] as const) result[key] = join(row[key])
    if (row.api !== undefined) {
      const api = record<APIRequest>(row.api)
      result.api = { ...api, body: join(api.body) }
    }
    if (row.datasetID !== undefined) {
      const dataset = links.get(identifier(row.datasetID))
      if (!dataset || row.data !== undefined) throw Error('共享数据集缺失或与独立数据冲突')
      remaining -= new TextEncoder().encode(dataset.data).length
      if (remaining < 0) throw Error('展开的测试数据超过 32 MB，请拆分文件')
      result.data = dataset.data
    } else if (row.data !== undefined) result.data = JSON.stringify(list(row.data))
    return result
  })
  return normalize({ projects: data.projects, sharedSteps, datasets, cases })
}

// Imports always append copies. Conflicts are review hints, never overwrite keys.
export function caseConflicts(saved: TestCase[], incoming: TestCase[], destination: string | null) {
  const keys = new Set<string>(),
    ids = new Set<string>(),
    names = new Set<string>()
  const nameKey = (c: TestCase) => [c.mode, c.name.trim().toLowerCase()].join('\n')
  const routeKey = (c: TestCase) => [c.api?.method, c.url].join('\n')
  for (const c of saved) {
    ids.add(c.id)
    if (destination !== null && (c.projectID || '') !== destination) continue
    names.add(nameKey(c))
    if (c.api) keys.add(routeKey(c))
  }
  const result = new Map<string, string>()
  for (const c of incoming) {
    const reasons = []
    if (ids.has(c.id)) reasons.push('同标识')
    if (names.has(nameKey(c))) reasons.push('同类型同名')
    if (c.api && keys.has(routeKey(c))) reasons.push('相同请求方法和地址')
    if (reasons.length) result.set(c.id, reasons.join('、'))
  }
  return result
}

export function parseCaseFile(text: string, format: CaseFormat) {
  const source = text.replace(/^\uFEFF/, '')
  if (!source.trim()) throw Error('用例文件为空')
  if (format === 'csv') return normalize(readCaseCSV(source))
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    throw Error('无法解析 JSON，请检查用例文件格式')
  }
  if (Array.isArray(value)) return normalize({ cases: value })
  const data = record<CaseBundle & { format: string; openapi: string; swagger: string }>(value)
  if (data.openapi || data.swagger) throw Error('接口文档请到「接口测试」使用「导入接口」')
  if (data.format === 'midscene-workbench-assets/1') throw Error('测试资产备份请在「运行设置」中恢复')
  if (data.format === reviewVersion) return readReview(data)
  if (data.format !== version) throw Error('请使用工作台导出的用例 JSON 或用例数组')
  return normalize(data)
}

export function encodeCaseFile(source: CaseBundle, format: CaseFormat) {
  const bundle = normalize(source)
  const steps = byID(bundle.sharedSteps)
  const chunks =
    format === 'git'
      ? [reviewFile(bundle)]
      : format === 'json'
        ? [JSON.stringify({ format: version, ...bundle }, null, 2)]
        : caseCSVLines(bundle, (c) => [...caseStepIDs(c, steps)].map((id) => steps.get(id)!))
  // Repeated shared steps can make the CSV far larger than its source.
  const encoder = new TextEncoder()
  const output: string[] = []
  let bytes = 0
  for (const chunk of chunks) {
    bytes += encoder.encode(chunk).length
    if (bytes > caseFileLimit) throw Error('用例文件超过 32 MB，请分批导出')
    output.push(chunk)
  }
  return output.join('')
}

function uniqueName(name: string, used: Set<string>) {
  let candidate = name
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = name + ' (' + n + ')'
  used.add(candidate.toLowerCase())
  return candidate
}

// Browser preview mirrors the native append-only transaction. The caller
// persists the entire result in a single localStorage write.
export function copyCaseBundle(data: Workspace, bundle: CaseBundle, destination: string | null) {
  const projects = [...data.projects]
  const root = destination ?? crypto.randomUUID()
  const groups = new Map<string, string>()
  if (destination === null) {
    const top = new Set(projects.filter((p) => !p.parentID).map((p) => p.name.toLowerCase()))
    projects.push({ id: root, name: uniqueName('导入用例', top), parentID: '' })
    for (const p of bundle.projects) groups.set(p.id, crypto.randomUUID())
    for (const p of bundle.projects) projects.push({ ...p, id: groups.get(p.id)!, parentID: groups.get(p.parentID) ?? root })
  } else if (root && !projects.some((p) => p.id === root)) throw Error('项目组已不存在，请重新选择')
  const sharedSteps = [...(data.sharedSteps ?? [])]
  const names = new Set(sharedSteps.map((s) => s.name.toLowerCase()))
  const ids = new Map<string, string>()
  for (const s of bundle.sharedSteps) {
    const id = crypto.randomUUID()
    ids.set(s.id, id)
    sharedSteps.push({ ...s, id, name: uniqueName(s.name, names) })
  }
  const datasets = [...(data.datasets ?? [])]
  const used = new Set(datasets.map((d) => d.name.toLowerCase())),
    datasetIDs = new Map<string, string>()
  for (const d of bundle.datasets ?? []) {
    const id = crypto.randomUUID()
    datasetIDs.set(d.id, id)
    datasets.push({ ...d, id, name: uniqueName(d.name, used) })
  }
  const added = bundle.cases.map((c) => {
    const row = { ...c, id: crypto.randomUUID(), projectID: groups.get(c.projectID || '') ?? root }
    if (c.datasetID) {
      const id = datasetIDs.get(c.datasetID)
      if (!id) throw Error('共享数据集缺失')
      row.datasetID = id
    }
    for (const key of bodyKeys) {
      row[key] = c[key].replace(/\{\{step:([\w-]+)\}\}/g, (_, id: string) => '{{step:' + ids.get(id) + '}}')
    }
    return row
  })
  return { workspace: { ...data, projects, sharedSteps, datasets, cases: [...data.cases, ...added] }, firstID: added[0]!.id }
}
