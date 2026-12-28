import type { Page } from '@playwright/test'

// Give the visual planner a chance to see a menu entry below the fold.
// Never click here. The original instruction must still run exactly once.
export async function revealMenuEntry(page: Page, instruction: string): Promise<boolean> {
  const match = instruction
    .trim()
    .match(
      /^(?:请\s*)?(?:进入|打开|点击)\s*(?:(?:左侧|右侧|侧边栏)?(?:导航栏|菜单)(?:中|里)?的?)?\s*[「『“"]?([\p{L}\p{N}_-]{1,40})[」』”"]?[。！]?$/u,
    )
  if (!match || /然后|并且|接着|之后|[并再后](?:点击|输入|选择|提交|打开|进入)/.test(match[1])) return false

  const item = page.getByText(match[1], { exact: true }).filter({ visible: true })
  try {
    // A single-page app may not have rendered the sidebar at DOMContentLoaded.
    if (!/^(?:请\s*)?点击/.test(instruction.trim())) {
      await item.first().waitFor({ state: 'visible', timeout: 1500 })
    }
    return await item.evaluateAll((items) => {
      if (items.length !== 1) return false
      const el = items[0]
      if (
        !el.closest(
          'nav, aside, ul, ol, menu, [role="menu"], [role="menubar"], [role="navigation"], [role="tree"], [role="list"]',
        ) ||
        el.closest('[inert], [hidden], [aria-hidden="true"], [aria-disabled="true"], :disabled') ||
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        return false
      const rect = el.getBoundingClientRect()
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY) || parent.scrollHeight <= parent.clientHeight)
          continue
        const top = parent.getBoundingClientRect().top + parent.clientTop
        if (rect.top >= top && rect.bottom <= top + parent.clientHeight) continue
        const before = parent.scrollTop
        parent.scrollBy({ top: rect.top - top + (rect.height - parent.clientHeight) / 2, behavior: 'instant' })
        return parent.scrollTop !== before
      }
      return false
    })
  } catch (error) {
    // A missing target or a navigation in progress should not suppress the AI step.
    if (
      page.isClosed() ||
      !(error instanceof Error) ||
      (error.name !== 'TimeoutError' && !error.message.includes('Execution context was destroyed'))
    )
      throw error
    return false
  }
}
