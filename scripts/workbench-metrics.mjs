// These functions run unmodified inside both Chromium and macOS WKWebView.
// They only access the isolated, local test page created by the benchmark.
export function prepareFixture({ size, history, seed = true, files = false }) {
  if (!files) {
    window.testErrors = []
    window.addEventListener('error', (e) => window.testErrors.push(e.message))
    window.addEventListener('unhandledrejection', (e) => window.testErrors.push(String(e.reason)))
  }
  if (!history && seed) {
    const projects = Array.from({ length: Math.ceil(size / 50) }, (_, i) => ({
      id: 'group-' + i,
      name: '订单项目 ' + (i + 1),
      parentID: '',
    }))
    const cases = Array.from({ length: size }, (_, i) => ({
      id: 'id-' + i,
      name: '订单权限验证 ' + String(i).padStart(5, '0'),
      projectID: 'group-' + Math.floor(i / 50),
      url: 'https://shop.invalid/orders/' + i,
      steps: '进入订单中心\n查询订单编号 ' + i + '\n点击商品详情',
      expected: '显示正确的商品名称和状态',
      mode: 'ai',
      script: '',
      egoScript: '',
      yaml: '',
    }))
    const library = { projects, cases, providers: [], selected: 'env' }
    if (files) return { library, records: [] }
    localStorage.setItem('midscene.preview.v1', JSON.stringify(library))
  }
  if (history) {
    const item = {
      id: 'sample',
      name: '查看订单',
      url: 'https://shop.invalid/',
      steps: '进入订单',
      expected: '成功',
      mode: 'ai',
      script: '',
      egoScript: '',
      yaml: '',
    }
    const records = Array.from({ length: size }, (_, i) => ({
      id: 'run-' + i,
      suiteName: '回归批次 ' + i,
      started: 1700000000000 - i * 10000,
      browser: 'headless',
      headless: true,
      workers: 1,
      duration: 120,
      status: 'passed',
      cases: [{ id: item.id, name: item.name, mode: item.mode, steps: [], status: 'passed', duration: 120 }],
    }))
    const library = { projects: [], cases: [item], providers: [], selected: 'env' }
    if (files) return { library, records }
    window.historyCalls = []
    window.mygo = {
      window: { setTitle: () => {} },
      callWith: async (name, [arg]) => {
        const method = name.split('.').at(-1)
        window.historyCalls.push(method)
        switch (method) {
          case 'CheckAppUpdate':
            return { current: '1.0.0', status: 'current', progress: 0 }
          case 'InitializeLimit':
            return
          case 'Environment':
            return { ready: true, name: 'fixture' }
          case 'Library':
            return library
          case 'RuntimeStatus':
            return { components: [], external: false, install: {} }
          case 'Board':
            return { active: [], used: 0, limit: 4, revision: 1, connections: 1, pending: 0 }
          case 'BoardChanges':
            return { version: '1' }
          case 'RecentResults':
            return { cases: [], suites: [], latestID: '' }
          case 'HistoryPage':
            return { offset: arg.offset, limit: 30, total: records.length, rows: records.slice(arg.offset, arg.offset + 30) }
          case 'RunDetail':
            return records[Number(arg.slice(4))]
          default:
            throw Error('Unexpected method ' + method)
        }
      },
    }
  }
  window.startupTasks = null
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    window.startupTasks = []
    new PerformanceObserver((list) => window.startupTasks.push(...list.getEntries().map(({ duration }) => duration))).observe({
      entryTypes: ['longtask'],
    })
  }
}

export async function measureFixture({ size, history }) {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const $ = (selector) => document.querySelector(selector)
  const count = (selector) => document.querySelectorAll(selector).length
  const elapsed = (start) => Math.round((performance.now() - start) * 10) / 10
  const waitFor = async (test, label) => {
    const start = performance.now()
    while (!test()) {
      if (performance.now() - start > 5000) throw Error(label + ' timed out. ' + window.testErrors.join(', '))
      await frame()
    }
  }
  await waitFor(() => $('#case-steps') && $('.case-row'), 'initialization')
  if (!history && $('.project-list .total-count')?.textContent !== String(size)) throw Error('Incomplete case library')
  await document.fonts.ready
  await frame()
  await frame()
  const firstPaint = elapsed(0)
  // Only count main-thread work through initial layout, before interaction.
  await new Promise((resolve) => setTimeout(resolve, 60))
  const longest = window.startupTasks === null ? null : Math.max(0, ...window.startupTasks)
  const metric = { firstPaint, longest, edits: [], filters: [], pages: [], mounted: 0 }
  if (history) {
    if (window.historyCalls?.includes('HistoryPage')) throw Error('History loaded before navigation')
    const show = async (btn, offset) => {
      const start = performance.now()
      $(btn).click()
      await waitFor(() => $('.history-entry strong')?.textContent === '回归批次 ' + offset, 'history page ' + offset)
      await frame()
      await frame()
      metric.pages.push(elapsed(start))
      metric.mounted = Math.max(metric.mounted, count('.history-entry'))
    }
    await show('nav [aria-label="运行历史"]', 0)
    for (let i = 30; i < size; i += 30) await show('[aria-label="批次下一页"]', i)
    if ($('.history-entry:last-child strong')?.textContent !== '回归批次 ' + (size - 1)) throw Error('Missing final page')
    if (window.historyCalls) {
      metric.historyReads = window.historyCalls.filter((method) => method === 'HistoryPage').length
      metric.detailReads = window.historyCalls.filter((method) => method === 'RunDetail').length
    }
  } else {
    const editor = $('#case-steps'),
      search = $('input[aria-label="搜索用例"]')
    const input = async (el, value, ready) => {
      const start = performance.now()
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }))
      if (ready) await waitFor(ready, 'filter ' + value)
      await frame()
      await frame()
      if (el.value !== value || document.activeElement !== el) throw Error('Input lost focus or content')
      metric.mounted = Math.max(metric.mounted, count('[data-list-index]'))
      return elapsed(start)
    }
    editor.focus()
    for (let i = 0; i < 20; i++) metric.edits.push(await input(editor, editor.value + '测'))
    search.focus()
    for (let i = 0; i < 5; i++) {
      const suffix = String(size - 1 - i).padStart(5, '0')
      for (const [query, expected] of [
        [suffix, 1],
        ['订单权限', size],
        ['项目 ' + Math.ceil(size / 50), 50],
        ['', size],
      ]) {
        metric.filters.push(
          await input(search, query, () => {
            const text = expected + ' 条' + (query ? '匹配' : '')
            if ($('.match-count')?.textContent !== text || !$('.case-row')) return false
            return expected !== 1 || !!$('[data-case="id-' + Number(suffix) + '"]')
          }),
        )
      }
    }
  }
  if (window.testErrors.length) throw Error(window.testErrors.join(', '))
  if ($('.global-error')) throw Error($('.global-error').textContent)
  return metric
}
