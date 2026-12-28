import type { PromptTrial } from '../mygo.ts'

// Only consume an explicit leading destination. URLs in a search term or an
// assertion are part of the instruction, not alternative navigation targets.
export function trialPlan(address: string, prompt: string, outcome: string) {
  let steps = prompt.trim()
  let url = address.trim()
  const entry = steps.match(
    /^(?:(?:请)?(?:打开|访问|进入|前往|open|visit)\s*)?(https?:\/\/[^\s，。；、<>「」“”]+?)(?:,?\s+|[，。；、]\s*|$)/i,
  )
  if (entry && (!url || url === entry[1])) {
    url = entry[1]!
    steps = steps.slice(entry[0].length).trim()
  }
  const check =
    steps.match(
      /(?:[，,。；;\n]\s*(?:然后|最后|并且|并|再)?|并且?)(?:验证|检查|确认(?!提交|保存|删除|支付|下单|购买)|断言|确保|预期(?:结果)?|期望|verify\b|expect\b)\s*[:：]?\s*(\S[^\n]*)$/i,
    ) ?? steps.match(/[，,。；;\n]\s*((?:页面|列表|结果|弹窗)?(?:不再显示|显示|出现|看到|可见)[^\n，,。；;]+)[。]?$/)
  const explicit = check?.[1]?.trim()
  if (check && explicit) steps = steps.slice(0, check.index).trim()
  const expected =
    outcome.trim() || explicit || (steps ? '根据页面上的可见结果，确认以下目标已达成。缺少明确证据时判定失败。\n' + steps : '')
  const trial: PromptTrial = { url, steps, expected }
  const issue = !url
    ? '请填写目标网址，或在提示词开头写「打开 https://…」。'
    : !/^https?:\/\//i.test(url) || !URL.canParse(url) || new URL(url).username || new URL(url).password || /\s/.test(url)
      ? '请使用不含账号密码的完整 HTTP 或 HTTPS 网址。'
      : entry && entry[1] !== url
        ? '开头的网址与目标网址不同，请只保留一个入口。'
        : !steps
          ? '请描述要在网页上完成的操作。'
          : ''
  return { trial, issue, explicit }
}

export function trialName(steps: string) {
  return Array.from(steps.split('\n')[0] || '业务试跑')
    .slice(0, 36)
    .join('')
}

export function playwrightSpec(name: string, url: string, script: string) {
  // Keep the body intact, including any multiline string literals.
  return [
    "import { test, expect } from '@playwright/test'",
    '',
    'test(' + JSON.stringify(name) + ', async ({ page, context }) => {',
    '  await page.goto(' + JSON.stringify(url) + ", { waitUntil: 'domcontentloaded' })",
    script,
    '})',
    '',
  ].join('\n')
}

export const missingAssertion = "throw new Error('请把上面的中文预期补充为 expect 断言')"
export function addVisibleCheck(script: string, text: string) {
  if (!text.trim() || !script.endsWith(missingAssertion)) return script
  return (
    script.slice(0, -missingAssertion.length) +
    'await expect(page.getByText(' +
    JSON.stringify(text.trim()) +
    ').filter({ visible: true }).first()).toBeVisible()'
  )
}
