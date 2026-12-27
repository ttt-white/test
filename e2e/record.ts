import { writeFileSync } from 'node:fs'
import type { Page } from 'playwright'

// Record only element identities, never page HTML or input values. Pair these
// with Midscene's executed actions (not suggested plans) by timestamp.
export async function observeTargets(page: Page, file: string, currentPage = false) {
  const targets: unknown[] = []
  await page.exposeBinding('__workbenchTarget', ({ frame }, data: unknown) => {
    if (frame !== page.mainFrame() || targets.length >= 2000 || !data || typeof data !== 'object') return
    if (JSON.stringify(data).length <= 2048) targets.push(data)
  })
  const install = () => {
    const identify = (node: Element) => {
      const testid = node.getAttribute('data-testid')
      if (testid && document.querySelectorAll('[data-testid="' + CSS.escape(testid) + '"]').length === 1)
        return { by: 'testId', value: testid }
      if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1)
        return { by: 'css', value: '#' + CSS.escape(node.id) }
      const hint = node.getAttribute('placeholder')
      if (hint && document.querySelectorAll('[placeholder="' + CSS.escape(hint) + '"]').length === 1)
        return { by: 'placeholder', value: hint }
      const text = node.textContent?.trim()
      if (
        node.matches('button,a,label') &&
        text &&
        text.length < 100 &&
        Array.from(document.querySelectorAll('button,a,label')).filter((el) => el.textContent?.trim() === text).length === 1
      )
        return { by: 'text', value: text }
      const name = node.getAttribute('name')
      if (name) {
        const selector = node.localName + '[name="' + CSS.escape(name) + '"]'
        if (document.querySelectorAll(selector).length === 1) return { by: 'css', value: selector }
      }
      const path: string[] = []
      let el: Element | null = node
      while (el && el.localName !== 'html') {
        const parent: Element | null = el.parentElement
        const pos = parent ? Array.from(parent.children).indexOf(el) + 1 : 1
        path.unshift(el.localName + ':nth-child(' + pos + ')')
        const selector = path.join(' > ')
        if (document.querySelectorAll(selector).length === 1) return { by: 'css', value: selector }
        el = parent
      }
      return null
    }
    const capture = (event: Event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return
      const node =
        event.target.closest('button,a,input,select,textarea,label,[role="button"],[contenteditable="true"]') ?? event.target
      const target = identify(node)
      if (!target) return
      const send = (window as unknown as { __workbenchTarget: (data: unknown) => Promise<void> }).__workbenchTarget
      void send({
        ...target,
        at: Date.now(),
        kind: event.type,
        private: node.matches('input[type="password"]'),
        option: node instanceof HTMLSelectElement && event.type === 'change' ? node.value : undefined,
      }).catch(() => {})
    }
    for (const name of ['pointerdown', 'input', 'change', 'keydown']) window.addEventListener(name, capture, true)
  }
  await page.addInitScript(install)
  if (currentPage) await page.evaluate(install)
  return () => {
    writeFileSync(file, JSON.stringify(targets), { mode: 0o600 })
  }
}
