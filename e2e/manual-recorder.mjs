// A disposable Chromium context records user-initiated actions on the entry
// origin only. Input values, text content and credentials never cross the bridge.
export async function recordActions(page, origin) {
  const rows = []
  const install = (origin) => {
    if (window !== window.top || location.origin !== origin) return
    function identify(node) {
      const id = node.getAttribute('data-testid')
      if (id && document.querySelectorAll('[data-testid="' + CSS.escape(id) + '"]').length === 1)
        return { kind: 'test', target: id }
      if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1)
        return { kind: 'css', target: '#' + CSS.escape(node.id) }
      const name = node.getAttribute('name')
      if (name) {
        const target = node.localName + '[name="' + CSS.escape(name) + '"]'
        if (document.querySelectorAll(target).length === 1) return { kind: 'css', target }
      }
      const path = []
      for (let el = node; el?.parentElement; el = el.parentElement) {
        path.unshift(el.localName + ':nth-child(' + (Array.from(el.parentElement.children).indexOf(el) + 1) + ')')
        if (document.querySelectorAll(path.join(' > ')).length === 1) return { kind: 'css', target: path.join(' > ') }
      }
    }
    function capture(event) {
      if (!event.isTrusted || !(event.target instanceof Element)) return
      const node = event.target.closest('input,button,select,textarea,a,[role="button"],[contenteditable="true"]') ?? event.target
      if (
        node.closest(
          'input[type=password],input[type=file],input[type=hidden],[autocomplete*=password],[autocomplete*=cc-],[autocomplete*=one-time-code]',
        ) ||
        /password|passwd|secret|token|credit.card|otp|验证码|密码/i.test(
          [node.id, node.getAttribute('name'), node.getAttribute('autocomplete')].join(' '),
        )
      )
        return
      const field = node.matches(
        'textarea,input:not([type=checkbox],[type=radio],[type=button],[type=submit]),[contenteditable=true]',
      )
      const checkable = node.matches('input[type=checkbox],input[type=radio]')
      let action, option
      if (event.type === 'change' && checkable) action = node.checked ? 'check' : 'uncheck'
      else if (event.type === 'change' && node instanceof HTMLSelectElement) {
        action = 'select'
        option = node.selectedIndex
      } else if (event.type === 'input' && field) action = 'fill'
      else if (event.type === 'keydown' && event.key === 'Enter' && field && !event.isComposing) action = 'enter'
      else if (event.type === 'click' && !field && !checkable && !node.matches('select,label,option,html,body')) action = 'click'
      else return
      const target = identify(node)
      if (target) void window.__workbenchManual({ ...target, action, option }).catch(() => {})
    }
    for (const name of ['click', 'input', 'change', 'keydown']) window.addEventListener(name, capture, true)
  }
  await page.exposeBinding('__workbenchManual', ({ frame }, event) => {
    if (frame !== page.mainFrame() || rows.length >= 1000 || !event || typeof event !== 'object') return
    if (!URL.canParse(frame.url()) || new URL(frame.url()).origin !== origin) return
    const { kind, target, action, option } = event
    if (typeof target !== 'string' || !target || target.length > 512 || !['test', 'css'].includes(kind)) return
    const locator = 'page.' + (kind === 'test' ? 'getByTestId' : 'locator') + '(' + JSON.stringify(target) + ')'
    let call
    if (action === 'select' && Number.isSafeInteger(option) && option >= 0) call = 'selectOption({index: ' + option + '})'
    else if (action === 'enter') call = "press('Enter')"
    else if (action === 'fill') call = "fill('') // 请补充非敏感测试数据"
    else if (['click', 'check', 'uncheck'].includes(action)) call = action + '()'
    else return
    const line = 'await ' + locator + '.' + call
    if (action === 'fill' && rows.at(-1) === line) return
    rows.push(line)
  })
  await page.addInitScript(install, origin)
  return () => rows.join('\n')
}
