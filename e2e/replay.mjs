import { unescapeContent } from '@midscene/core/dump'
import { readReportDumpScripts } from '@midscene/core/report'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Read data tags with Midscene's parser, never load the HTML viewer. Do not
// forward raw model messages, model reasoning, DOM snapshots or HTML to MyGo.
const file = process.argv[2]
const labels = {
  Plan: '规划操作',
  Locate: '定位元素',
  Tap: '点击',
  Click: '点击',
  DoubleClick: '双击',
  RightClick: '右键点击',
  MiddleClick: '中键点击',
  Hover: '悬停',
  Input: '输入文字',
  ClearInput: '清空输入框',
  KeyboardPress: '按键',
  Scroll: '滚动页面',
  Sleep: '等待',
  WaitFor: '等待条件',
  Assert: '验证结果',
  DragAndDrop: '拖放',
  SelectOption: '选择选项',
  LongPress: '长按',
  Navigate: '打开页面',
  GoBack: '返回上一页',
  Query: '读取页面',
}
const frames = []
const scripts = {}
const q = JSON.stringify
const comment = (value) =>
  String(value ?? '')
    .replace(/[\n\r\u2028\u2029]+/g, ' ')
    .slice(0, 350)
const text = (value) => (typeof value === 'string' ? value.slice(0, 800) : '')
function locator(event, description) {
  if (event?.value && typeof event.value === 'string') {
    const value = q(event.value)
    switch (event.by) {
      case 'testId':
        return `page.getByTestId(${value})`
      case 'placeholder':
        return `page.getByPlaceholder(${value}, { exact: true })`
      case 'text':
        return `page.getByText(${value}, { exact: true })`
      case 'css':
        return `page.locator(${value})`
    }
  }
  // Older reports have no DOM target log. A quoted placeholder often gives a
  // portable locator. Only interpolate JSON string literals in generated code.
  const hint = description?.match(/(?:placeholder|占位符)[^'"“‘]*['"“‘]([^'"”’]+)['"”’]/i)?.[1]
  if (hint) return `page.getByPlaceholder(${q(hint)}, { exact: true })`
  return ''
}
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0
function actionCode(task, events) {
  const { param: p = {}, subType: action, uiContext: context = {} } = task
  const start = task.timing?.start ?? 0,
    end = task.timing?.end ?? start
  const relevant = events.filter((e) => e.at >= start - 50 && e.at <= end + 50)
  const event = relevant.find((e) => e.kind === (action === 'Input' ? 'input' : 'pointerdown')) ?? relevant[0]
  const target = locator(event, text(p.locate?.description))
  const point = p.locate?.center
  const dpr = Number(context.deprecatedDpr) || 1
  const coords =
    Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
      ? point.map((n) => Math.round(n / dpr)).join(', ')
      : ''
  const option = relevant.find((e) => typeof e.option === 'string')
  if (option && target) return `await ${target}.selectOption(${q(option.option)})`
  if (['Tap', 'Click', 'DoubleClick', 'RightClick', 'MiddleClick', 'Hover', 'LongPress'].includes(action)) {
    const method = action === 'DoubleClick' ? 'dblclick' : action === 'Hover' ? 'hover' : 'click'
    const arg =
      action === 'RightClick'
        ? "{ button: 'right' }"
        : action === 'MiddleClick'
          ? "{ button: 'middle' }"
          : action === 'LongPress'
            ? '{ delay: 800 }'
            : ''
    if (target) return `await ${target}.${method}(${arg})`
    if (coords)
      return `await page.mouse.${method === 'hover' ? 'move' : method}(${coords}${arg ? ', ' + arg : ''}) // 按原窗口坐标定位`
  }
  if (action === 'Input' || action === 'ClearInput') {
    if (event?.private) return "throw new Error('请自行补充密码输入步骤')"
    const value = q(action === 'ClearInput' || p.mode === 'clear' ? '' : String(p.value ?? ''))
    if (target) return `await ${target}.${['append', 'typeOnly'].includes(p.mode) ? 'pressSequentially' : 'fill'}(${value})`
    const lines = coords ? [`await page.mouse.click(${coords}) // 按原窗口坐标定位`] : []
    if (!['append', 'typeOnly'].includes(p.mode))
      lines.push("await page.keyboard.press('ControlOrMeta+A')", "await page.keyboard.press('Backspace')")
    if (value !== '""') lines.push(`await page.keyboard.insertText(${value})`)
    return lines.join('\n')
  }
  if (action === 'KeyboardPress' && nonempty(p.keyName)) return `await page.keyboard.press(${q(p.keyName)})`
  if (action === 'Scroll') {
    const delta = (Number(p.distance) || 500) * (['up', 'left'].includes(p.direction) ? -1 : 1)
    return `await page.mouse.wheel(${['left', 'right'].includes(p.direction) ? delta + ', 0' : '0, ' + delta})`
  }
  if (action === 'Sleep' && Number.isFinite(p.timeMs)) return `await page.waitForTimeout(${p.timeMs})`
  if (action === 'GoBack') return 'await page.goBack()'
  return `throw new Error(${q('请补充此操作的脚本 · ' + (labels[action] ?? '自定义操作'))})`
}
function assertion(expected, tasks) {
  // Prefer a verifiable assertion over an always-passing placeholder. A natural
  // language assertion cannot always be represented by a DOM matcher.
  // A goal-only trial asks the model to judge the entire operation. Quoted
  // controls in that operation are not evidence that the goal was reached.
  if (expected.startsWith('根据页面上的可见结果，确认以下目标已达成'))
    return "throw new Error('请把上面的中文预期补充为 expect 断言')"
  const visible = expected.match(
    /^(?:页面|列表|结果|弹窗)?(?:上)?(?:应当|应该|应)?(不再|没有|未|不)?(?:显示|出现|包含|看到|可见)\s*[:：]?\s*([\p{Script=Han}a-z\d.!_-]{1,64})。?$/iu,
  )
  if (visible && /\p{Script=Han}/u.test(visible[2]) && !/并且|同时|或者/.test(visible[2])) {
    const target = `page.getByText(` + q(visible[2]) + `).filter({ visible: true }).first()`
    return 'await expect(' + target + ').' + (visible[1] ? 'toBeHidden' : 'toBeVisible') + '()'
  }
  const input = tasks.findLast((t) => t.subType === 'Input' && nonempty(t.param?.value) && expected.includes(t.param.value))
    ?.param.value
  const phrase = expected.match(/[“"「]([^”"」]+)[”"」]/)?.[1]
  const want = phrase || input
  if (want) {
    const target = `page.getByText(${q(want)}, { exact: true }).first()`
    const lines = [
      `await expect(${target}).${/(不出现|不显示|不再显示|不包含|不可见|已消失)/.test(expected) ? 'toBeHidden' : 'toBeVisible'}()`,
    ]
    if (/待办/.test(expected) && /未完成|已完成|标记为完成/.test(expected)) {
      lines.push(
        `await expect(page.getByRole('listitem').filter({ hasText: ${q(want)} }).getByRole('checkbox')).${expected.includes('未完成') ? 'not.' : ''}toBeChecked()`,
      )
    }
    return lines.join('\n')
  }
  if (/复选框/.test(expected) && /第一.{0,10}选中/.test(expected) && /第二.{0,10}未选中/.test(expected))
    return "await expect(page.getByRole('checkbox').nth(0)).toBeChecked()\nawait expect(page.getByRole('checkbox').nth(1)).not.toBeChecked()"
  const literal = expected.match(/(?:显示|出现|包含|可见)\s*(.*)$/)?.[1]
  if (literal && /^[a-z\d !.,_-]+( 和 [a-z\d !.,_-]+)*$/i.test(literal))
    return literal
      .split(' 和 ')
      .map((value) => `await expect(page.locator('body')).toContainText(${q(value.trim())})`)
      .join('\n')
  return "throw new Error('请把上面的中文预期补充为 expect 断言')"
}
for (const { openTag, content } of readReportDumpScripts(file)) {
  const dump = JSON.parse(unescapeContent(content))
  const title = openTag.match(/playwright_test_title="(\d+)/)?.[1] ?? dump.groupName?.match(/^\d+/)?.[0]
  if (!title) continue
  const index = Number(title) - 1
  const eventsPath = join(dirname(file), `targets-${index}.json`)
  const events = existsSync(eventsPath) ? JSON.parse(readFileSync(eventsPath, 'utf8')) : []
  const lines = ['// 根据实际操作生成，请核对定位方式及断言。目标网址已自动打开。']
  const actions = []
  let asserted = false
  for (const ex of dump.executions ?? []) {
    const instruction = text(ex.name).replace(/^(Act|Assert|AI Action|Action|aiAct|aiAssert|Log)\s*[-:]\s*/i, '')
    let commented = false
    for (const task of ex.tasks ?? []) {
      const { subType: kind, param: p = {}, timing = {}, uiContext: ui = {} } = task
      const success = task.status === 'finished' && !(kind === 'Assert' && task.output === false)
      const point = p.locate?.center ?? task.output?.element?.center
      const relative = (i, size) =>
        Number.isFinite(point?.[i]) && size > 0 ? Math.min(100, Math.max(0, (point[i] / size) * 100)) : -1
      const screenshot = task.recorder?.findLast((entry) => entry.screenshot?.id)?.screenshot ?? ui.screenshot
      let title =
        task.type === 'Log' && instruction.startsWith('原生下拉选择 · ')
          ? '选择下拉选项'
          : (labels[kind] ?? (task.type === 'Action Space' ? '执行操作' : '分析页面'))
      let detail = ''
      if (kind === 'Plan' && task.output?.actions?.length === 0 && success) {
        title = '步骤完成'
        const output = text(task.output.output)
        if (/[\u4e00-\u9fff]/.test(output)) detail = output
      }
      if (kind === 'KeyboardPress') detail = text(p.keyName) === 'Enter' ? '回车键' : text(p.keyName)
      if (kind === 'Assert') detail = success ? '实际结果符合预期' : '未通过预期结果验证'
      if (kind === 'Input') detail = '已向目标输入框填写内容'
      frames.push({
        index,
        title,
        instruction,
        detail,
        at: timing.start ?? 0,
        duration: Math.round(timing.cost ?? 0),
        tokens: task.usage?.total_tokens ?? 0,
        status: success ? 'passed' : 'failed',
        image: screenshot?.id ?? '',
        x: relative(0, ui.shotSize?.width),
        y: relative(1, ui.shotSize?.height),
      })
      if (task.type === 'Log' && success && ex.name?.startsWith('Log - 原生下拉选择 · ')) {
        try {
          const choice = JSON.parse(p.content)
          if (nonempty(choice.selector) && nonempty(choice.label)) {
            lines.push(
              '',
              '// ' + comment(ex.name.slice(6)),
              'await page.locator(' + q(choice.selector) + ').selectOption({ label: ' + q(choice.label) + ' })',
            )
            actions.push({ subType: 'SelectOption' })
          }
        } catch {
          /* A regular user report log, not a structured selection. */
        }
      }
      if (task.type === 'Action Space' && success) {
        if (!commented) {
          lines.push('', `// ${comment(instruction)}`)
          commented = true
        }
        actions.push(task)
        lines.push(actionCode(task, events))
      }
      if (kind === 'Assert') {
        asserted = true
        lines.push('', `// 验证 · ${comment(instruction)}`, assertion(instruction, actions))
      }
    }
  }
  if (actions.some((task) => task.subType !== 'Sleep')) {
    if (!asserted) lines.push("throw new Error('本次运行未到达断言，请补齐剩余步骤')")
    scripts[index] = lines.join('\n')
  }
}
process.stdout.write(JSON.stringify({ frames, scripts }))
