// Runs in the embedded Node.js runtime of ego-browser. It only receives the
// page assigned to this worker. Model credentials stay in the host process.
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { Script } from 'node:vm'

// These ego-browser calls register element refs, including after an action.
// A raw CDP acknowledgement during registration can invalidate those refs
// *after* a click has already been dispatched. Never retry the action.
const refOperations = new Set([
  'snapshot',
  'click',
  'dblclick',
  'hover',
  'dragAndDrop',
  'fill',
  'selectOption',
  'focus',
  'press',
  'setInputFiles',
  'waitForSelector',
])

// The video and call observers share ego's single event queue. Consume each
// event once, in the assigned task space only. No event payload is forwarded.
async function observeNetwork(page, url, sites) {
  const { flowCollector } = await import('./api-flow.ts')
  const flow = flowCollector(url, sites)
  await page.cdp('Network.enable', { maxPostDataSize: 0 })
  let offset
  function consume(method, params) {
    if (method === 'Network.requestWillBeSent') {
      offset ??= (params.wallTime - params.timestamp) * 1000
      const at = Math.round(params.wallTime * 1000)
      if (params.redirectResponse) {
        flow.finish(params.requestId, params.redirectResponse.status, at)
        return
      }
      const req = params.request
      flow.start(params.requestId, params.type, req.method, req.url, !!req.hasPostData, at)
    } else if (method === 'Network.responseReceived' || method === 'Network.loadingFailed') {
      flow.finish(params.requestId, params.response?.status || 0, Math.round(params.timestamp * 1000 + (offset || 0)))
    }
  }
  return { consume, traffic: flow.traffic }
}

async function capture(page, send, observe) {
  // page.screenshot() is for individual PNGs. CDP supplies frames between
  // actions, including scrolling, transitions and edits during long scripts.
  await page.cdp('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 })
  let polling = false
  let usingRefs = 0
  let pending = Promise.resolve()
  let lastFrame = 0
  // On background tabs the first compositor event can arrive only after an
  // action has finished. Anchor the start and end to real viewport images.
  async function still() {
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 82 }, { timeout: 1800 })
    lastFrame = Date.now() / 1000
    send({ frame: data, at: lastFrame })
  }
  async function drain() {
    for (const { method, params } of await page.events()) {
      observe(method, params)
      if (method !== 'Page.screencastFrame') continue
      await page.cdp('Page.screencastFrameAck', { sessionId: params.sessionId })
      const at = params.metadata.timestamp || Date.now() / 1000
      if (at <= lastFrame) continue
      lastFrame = at
      send({ frame: params.data, at })
    }
  }
  await drain().catch(() => {})
  if (!lastFrame) await still().catch(() => {})
  const timer = setInterval(() => {
    if (polling || usingRefs) return
    polling = true
    pending = drain()
      .catch(() => clearInterval(timer))
      .finally(() => {
        polling = false
      })
  }, 25)
  // This guard is local to the assigned tab. Other pages and long waits for
  // navigation, network or page conditions keep recording independently.
  const guarded = new Proxy(page, {
    get(target, key) {
      const value = Reflect.get(target, key, target)
      if (typeof value !== 'function') return value
      if (!refOperations.has(key)) return value.bind(target)
      return async (...args) => {
        usingRefs++
        try {
          await pending
          return await value.apply(target, args)
        } finally {
          usingRefs--
        }
      }
    },
  })
  const stop = async () => {
    clearInterval(timer)
    await pending
    try {
      await drain()
      if (Date.now() / 1000 - lastFrame > 0.06) await still()
    } finally {
      await page.cdp('Page.stopScreencast')
    }
  }
  return {
    page: guarded,
    stop,
    async flush() {
      await pending
      if (!polling) await drain()
      else await pending
    },
  }
}

async function perform(page, op, args) {
  const target = args.target
  if (target) await page.mouse.click(target.x, target.y, { label: '定位测试控件' })
  switch (op) {
    case 'open': {
      await page.goto(args.url, { timeout: 35000, waitUntil: 'domcontentloaded' })
      const status = await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.responseStatus)
      if (status >= 400) throw Error('页面返回 HTTP ' + status)
      return
    }
    case 'login': {
      const { loginToSite } = await import('./login.ts')
      return loginToSite(page, args)
    }
    case 'select': {
      const { findNativeChoice, isChoiceSelected } = await import('./native-select.ts')
      const option = await page.evaluate(findNativeChoice, args)
      if (!option) return null
      if (!option.selected) await page.selectOption(option.selector, { label: option.label })
      if (!(await page.evaluate(isChoiceSelected, option))) throw Error('下拉选项未生效，请检查页面是否重新加载或重置选项')
      return option
    }
    case 'size':
      return page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    case 'url':
      return page.url()
    case 'snapshot':
      return page.snapshot()
    case 'screenshot':
      return page.screenshot({ path: args.path, scale: 'css' })
    case 'click':
      return page.mouse.click(args.x, args.y, { ...args.options, label: '点击测试控件' })
    case 'move':
      return page.mouse.move(args.x, args.y, { label: '悬停测试控件' })
    case 'drag': {
      await page.mouse.move(args.from.x, args.from.y, { label: '拖动测试控件' })
      await page.mouse.down()
      try {
        await page.mouse.move(args.to.x, args.to.y, { steps: 10, label: '移动到目标位置' })
      } finally {
        await page.mouse.up()
      }
      return
    }
    case 'scroll': {
      const center = args.center ?? (await page.evaluate(() => [innerWidth / 2, innerHeight / 2]))
      await page.mouse.move(center[0], center[1], { label: '定位滚动区域' })
      return page.mouse.wheel(args.dx, args.dy, { label: '滚动测试页面' })
    }
    case 'press':
      return page.keyboard.press(args.key)
    case 'type': {
      if (args.replace) {
        await page.keyboard.press('ControlOrMeta+A')
        await page.keyboard.press('Backspace')
      }
      if (args.value) await page.keyboard.insertText(args.value)
      return
    }
    // Only an explicit YAML javascript step runs in the page. Model actions
    // are restricted to the input primitives above.
    case 'javascript':
      return page.evaluate(args.code)
    case 'script': {
      // Local, explicitly authored ego scripts run as a function body. No
      // Playwright API or agent-generated code is executed in this runtime.
      const execute = new Script('(async (page, assert' + (args.data ? ', data' : '') + ') => {\n' + args.code + '\n})', {
        filename: 'ego-script.js',
        lineOffset: -1,
      }).runInThisContext()
      await execute(page, assert, args.data)
      return
    }
    default:
      throw Error('未知的 ego lite 操作')
  }
}

export async function serve(page, socketPath, parallel) {
  const socket = connect(socketPath)
  const send = (data) => {
    if (!socket.destroyed) socket.write(JSON.stringify(data) + '\n')
  }
  const messages = createInterface({ input: socket, crlfDelay: Infinity })
  let recording
  let network
  const observe = (method, params) => network?.consume(method, params)
  async function drainNetwork() {
    if (recording) return recording.flush()
    for (const { method, params } of await page.events()) observe(method, params)
  }
  let focusEmulated = false
  let todoScript
  try {
    for await (const line of messages) {
      const { id, op, args } = JSON.parse(line)
      try {
        if (op === 'close') {
          if (recording) await recording.stop().catch(() => {})
          recording = undefined
          send({ id })
          break
        }
        if (op === 'watchCalls') {
          await page.events()
          network = await observeNetwork(page, args.url, args.sites)
          send({ id, result: true })
          continue
        }
        if (op === 'finishCalls') {
          await drainNetwork()
          send({ id, result: network?.traffic })
          network = undefined
          await page.cdp('Network.disable').catch(() => {})
          continue
        }
        if (op === 'record') {
          recording = await capture(page, send, observe)
          send({ id })
          continue
        }
        // Background tabs otherwise stall while ego waits for a visual update
        // after input. Emulate focus only on our assigned tab, never switch the
        // user's foreground tab or modify the browser profile.
        if (parallel && op === 'open') {
          focusEmulated = await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }).then(
            () => true,
            () => false,
          )
        }
        let scope
        if (op === 'open' && args.isolated) {
          scope = 'midscene-todo-' + randomUUID()
          const { todoInitScript } = await import('./todo.ts')
          const source = todoInitScript(scope)
          await page.cdp('Page.enable')
          todoScript = (await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source })).identifier
          if (!todoScript) throw Error('无法初始化独立的 TodoMVC 测试列表')
        }
        const result = await perform(recording?.page ?? page, op, args)
        if (network && !recording) await drainNetwork().catch(() => {})
        if (scope && !(await page.evaluate((id) => window.__midsceneTodoScope === id, scope)))
          throw Error('TodoMVC 未启用独立待办列表，已停止本条用例以保护原有数据')
        send({ id, result })
      } catch (e) {
        send({ id, error: String(e?.message || 'ego lite 操作失败').slice(0, 600) })
      }
    }
  } finally {
    if (recording) await recording.stop().catch(() => {})
    if (network) await page.cdp('Network.disable').catch(() => {})
    if (todoScript) await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: todoScript }).catch(() => {})
    if (focusEmulated) await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {})
    socket.end()
  }
}
