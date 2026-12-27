import type { CaseBundle, Project, SharedStep, TestCase } from '../mygo.ts'
import { csvRows } from './data.ts'

const headers = {
  name: '用例名称',
  url: '目标网址',
  steps: '操作步骤',
  expected: '预期结果',
  mode: '执行模式',
  projectPath: '项目路径',
  script: 'Playwright 脚本',
  egoScript: 'ego lite 脚本',
  yaml: 'YAML',
  data: '测试数据',
  api: '接口配置',
  sharedSteps: '公共步骤',
  tags: '标签',
  owner: '负责人',
  priority: '优先级',
}
const keys = Object.keys(headers) as (keyof typeof headers)[]

// Quoting alone does not stop spreadsheet apps from evaluating formulas.
// Escape literal leading apostrophes as well so our own reader is lossless.
const needsPrefix = /^(?:'|[\t\r\n]|\s*[=+@\-＝＋＠－])/
function cell(value: string) {
  const safe = needsPrefix.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}
function unescapeCell(value: string) {
  return value.startsWith("'") && needsPrefix.test(value.slice(1)) ? value.slice(1) : value
}

// Each CSV row carries its own dependencies so filtered rows remain usable.
export function* caseCSVLines(bundle: CaseBundle, references: (c: TestCase) => SharedStep[]) {
  const groups = new Map(bundle.projects.map((p) => [p.id, p]))
  const columns = bundle.cases.some((c) => c.mode === 'api') ? keys : keys.filter((k) => k !== 'api')
  yield '\uFEFF' + columns.map((key) => headers[key]).join(',') + '\r\n'
  for (const c of bundle.cases) {
    const path: string[] = []
    for (let p = groups.get(c.projectID || ''); p; p = groups.get(p.parentID)) path.unshift(p.name)
    const steps = references(c)
    const fields = {
      ...c,
      projectPath: path.length ? JSON.stringify(path) : '',
      api: c.api ? JSON.stringify(c.api) : '',
      sharedSteps: steps.length ? JSON.stringify(steps) : '',
    }
    yield columns.map((key) => cell(fields[key] ?? '')).join(',') + '\r\n'
  }
}

function json(text: string, column: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw Error(column + ' 应为有效的 JSON')
  }
}
export function readCaseCSV(text: string) {
  const rows = csvRows(text)
  const columns = Object.keys(rows[0] ?? {})
  const names = keys.map((key) => [key, columns.includes(headers[key]) ? headers[key] : key] as const)
  if (!rows.length) throw Error('CSV 中没有用例')
  if (!columns.includes('用例名称') && !columns.includes('name')) throw Error('CSV 缺少「用例名称」列，请参考导入模板')
  if (keys.some((key) => columns.includes(headers[key]) && columns.includes(key))) throw Error('CSV 中同一列请只保留一个表头')
  const projects = new Map<string, Project>()
  const steps = new Map<string, unknown>()
  const cases = rows.map((row, i) => {
    try {
      const fields = Object.fromEntries(names.map(([key, name]) => [key, unescapeCell(row[name] ?? '')])) as Record<
        keyof typeof headers,
        string
      >
      const { projectPath, sharedSteps, api, ...c } = fields
      let projectID = ''
      if (projectPath.trim()) {
        const path = projectPath.trim().startsWith('[') ? json(projectPath, headers.projectPath) : [projectPath]
        if (!Array.isArray(path) || path.length > 128) throw Error('请检查项目路径')
        for (const name of path) {
          if (typeof name !== 'string' || !name.trim()) throw Error('项目组名称不能为空')
          const key = JSON.stringify([projectID, name.trim().toLowerCase()])
          if (!projects.has(key)) projects.set(key, { id: 'p' + projects.size, name: name.trim(), parentID: projectID })
          projectID = projects.get(key)!.id
        }
      }
      if (sharedSteps.trim()) {
        const refs = json(sharedSteps, headers.sharedSteps)
        if (!Array.isArray(refs)) throw Error('公共步骤应为 JSON 数组')
        for (const s of refs) {
          if (!s || typeof s.id !== 'string') throw Error('公共步骤缺少标识')
          if (steps.has(s.id) && JSON.stringify(steps.get(s.id)) !== JSON.stringify(s)) throw Error('同一公共步骤出现不同定义')
          steps.set(s.id, s)
        }
      }
      return { ...c, projectID, ...(api.trim() ? { api: json(api, headers.api) } : {}) }
    } catch (e) {
      throw Error('CSV 第 ' + (i + 2) + ' 行 · ' + (e as Error).message, { cause: e })
    }
  })
  return { projects: [...projects.values()], cases, sharedSteps: [...steps.values()] }
}
