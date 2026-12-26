import { dump, JSON_SCHEMA, load, YAMLException } from 'js-yaml'

interface Input {
  name: string
  url: string
  yaml: string
  steps: string
  expected: string
}
type Fields = Record<string, unknown>
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value)
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const targets = ['web', 'page', 'target', 'browser']
const localActions = ['javascript', 'sleep', 'recordToReport', 'logScreenshot']
const actions = new Set([
  ...localActions,
  'ai',
  'aiAction',
  'aiAct',
  'aiAssert',
  'aiTap',
  'aiDoubleClick',
  'aiRightClick',
  'aiMiddleClick',
  'aiHover',
  'aiLongPress',
  'aiInput',
  'aiClearInput',
  'aiScroll',
  'aiKeyboardPress',
  'aiWaitFor',
  'aiQuery',
  'aiString',
  'aiNumber',
  'aiBoolean',
  'aiAsk',
  'aiLocate',
  'runGherkinScenario',
  'Tap',
  'DoubleClick',
  'RightClick',
  'MiddleClick',
  'Hover',
  'LongPress',
  'Input',
  'ClearInput',
  'Scroll',
  'KeyboardPress',
  'GoBack',
  'Navigate',
  'DragAndDrop',
])

// Keep the editable YAML independent of the Playwright draft. The desktop
// URL field supplies the target unless an imported document includes one.
export function fromSteps(row: Pick<Input, 'name' | 'steps' | 'expected'>) {
  const lines = row.steps
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  const flow: Array<Record<string, string>> = lines.map((aiAct) => ({ aiAct }))
  if (row.expected.trim()) flow.push({ aiAssert: row.expected.trim() })
  if (!flow.length) flow.push({ aiAssert: '页面已经正常加载' })
  return dump({ tasks: [{ name: row.name.trim() || '检查页面', flow }] }, { lineWidth: -1, noRefs: true })
}

export function parseYaml(source: string) {
  if (!source.trim()) throw new Error('请填写 YAML 脚本')
  if (source.length > 512 * 1024) throw new Error('YAML 文件过大，请控制在 512 KB 内')
  let data: unknown
  try {
    data = load(source, { schema: JSON_SCHEMA })
  } catch (e) {
    if (e instanceof YAMLException && e.mark) {
      const lines = source.split(/\r?\n/)
      const row = Math.min(e.mark.line + 1, lines.length)
      const col = e.mark.line >= lines.length ? (lines.at(-1)?.length ?? 0) + 1 : e.mark.column + 1
      throw new Error(`YAML 第 ${row} 行第 ${col} 列格式有误，请检查缩进、引号和重复字段`)
    }
    throw new Error('YAML 格式有误，请检查脚本')
  }
  if (!object(data)) throw new Error('请使用 Midscene 的 tasks 和 flow 结构')
  // Never let SDK interpolation insert environment credentials into a page,
  // prompt or report. Validate decoded values too, including escaped strings.
  const seen = new WeakSet<object>()
  function check(value: unknown) {
    if (typeof value === 'string' && value.includes('${')) throw new Error('工作台不展开 YAML 中的环境变量，请填写明确的测试内容')
    if (!value || typeof value !== 'object') return
    if (seen.has(value)) throw new Error('请展开 YAML 引用后再运行')
    seen.add(value)
    for (const [key, v] of Object.entries(value)) {
      check(key)
      check(v)
    }
  }
  check(data)
  const unsupported = Object.keys(data).find((k) => k !== 'tasks' && !targets.includes(k))
  if (unsupported) throw new Error(`不支持顶层字段 ${unsupported}，请使用 web.url 和 tasks。浏览器及模型由工作台管理`)
  const sources = targets.filter((k) => data[k] !== undefined)
  if (sources.length > 1) throw new Error('只能指定一个网页目标')
  let url = ''
  if (sources[0]) {
    const target = data[sources[0]]
    if (!object(target) || !nonempty(target['url'])) throw new Error('请填写 web.url 目标网址')
    if (Object.keys(target).some((k) => k !== 'url')) throw new Error('工作台仅从网页配置读取 url，请在工具栏设置浏览器参数')
    url = target['url'].trim()
    if (!URL.canParse(url) || !/^https?:\/\//i.test(url) || new URL(url).username || new URL(url).password)
      throw new Error('YAML 目标必须是不含账号密码的 HTTP 或 HTTPS 网址')
  }
  if (!Array.isArray(data['tasks']) || !data['tasks'].length) throw new Error('tasks 应为非空任务列表')
  let model = false,
    steps = 0
  const tasks = data['tasks'].map((task: unknown, i: number) => {
    const at = `第 ${i + 1} 个任务`
    if (!object(task) || !Array.isArray(task['flow']) || !task['flow'].length) throw new Error(`${at} 缺少非空 flow 步骤列表`)
    if (task['continueOnError'] !== undefined && typeof task['continueOnError'] !== 'boolean')
      throw new Error(`${at} 的 continueOnError 应为 true 或 false`)
    const name = nonempty(task['name']) ? task['name'].trim() : `任务 ${i + 1}`
    for (const [j, item] of task['flow'].entries()) {
      const where = `${at}第 ${j + 1} 步`
      const keys = object(item) ? Object.keys(item).filter((k) => actions.has(k)) : []
      const key = keys[0]
      if (!key || keys.length !== 1) throw new Error(`${where} 应包含一个支持的操作，例如 aiAct、aiAssert、javascript 或 sleep`)
      if (key === 'sleep' && (!Number.isInteger(item[key]) || item[key] <= 0))
        throw new Error(`${where} 的 sleep 需要正整数毫秒数`)
      if (key === 'javascript' && !nonempty(item[key])) throw new Error(`${where} 请填写 javascript 脚本`)
      if (
        ['aiAct', 'aiAction', 'ai', 'aiAssert', 'aiWaitFor'].includes(key) &&
        !nonempty(item[key]) &&
        !nonempty(item[key]?.prompt) &&
        !nonempty(item.instruction)
      )
        throw new Error(`${where} 请填写 ${key} 的指令`)
      if (!localActions.includes(key)) model = true
      steps++
    }
    return { name, flow: task['flow'], continueOnError: task['continueOnError'] === true }
  })
  return { url, model, tasks, steps }
}

export function inspectYaml(row: Input) {
  const yaml = row.yaml.trim() ? row.yaml : fromSteps(row)
  const plan = parseYaml(yaml)
  return {
    yaml,
    url: plan.url || row.url,
    name: row.name || plan.tasks[0]?.name,
    model: plan.model,
    javascript: plan.tasks.some((task) => task.flow.some((item: Fields) => Object.hasOwn(item, 'javascript'))),
  }
}

export function executableYaml(source: string) {
  const { tasks } = parseYaml(source)
  // Serialize only validated tasks. Playwright owns navigation and output files.
  return dump({ tasks }, { lineWidth: -1, noRefs: true })
}
