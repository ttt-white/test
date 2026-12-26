import type { PlayWrightAiFixtureType } from '@midscene/web/playwright'
import { test as base, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { Script } from 'node:vm'
import { configureAgent } from './agent'
import { findNativeChoice, isChoiceSelected, type SelectRequest } from './native-select'
import { observeTargets } from './record'
import { planningLimit } from './settings'
import { executableYaml, parseYaml } from './yaml'

const dir = process.env.WB_DIR!
type Case = { name: string; url: string; steps: string; expected: string; mode: string; script: string; yaml: string }
const cases: Case[] = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'))
// Load the CJS build to avoid re-entering semver's circular ESM imports on Node 24.2.
const modelTest = () => {
  const { PlaywrightAiFixture } = createRequire(import.meta.url)(
    '@midscene/web/playwright',
  ) as typeof import('@midscene/web/playwright')
  return base.extend<PlayWrightAiFixtureType>(PlaywrightAiFixture({ cache: false, replanningCycleLimit: planningLimit() }))
}
const ai = cases.some((c) => c.mode !== 'script') ? modelTest() : null

// Keep all tests on one worker configuration so Playwright runs interleaved
// AI and script cases in registration order. Credentials are removed while
// an explicitly trusted local script is active, including for mixed batches.
async function withoutModel(run: () => Promise<void>) {
  const settings = Object.entries(process.env).filter(([key]) => key.startsWith('MIDSCENE_') || key.startsWith('OPENAI_'))
  for (const [key] of settings) delete process.env[key]
  try {
    await run()
  } finally {
    for (const [key, value] of settings) process.env[key] = value
  }
}
async function open(page: Page, url: string) {
  await base.step(`打开 ${url}`, async () => {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' })
    if (response && !response.ok()) throw new Error(`页面返回 HTTP ${response.status()}`)
  })
}
async function screenshot(page: Page, index: number) {
  if (!page.isClosed()) await page.screenshot({ path: join(dir, `case-${index}.png`), timeout: 5000 }).catch(() => undefined)
}
function compile(body: string) {
  // Interpret only the user's own script, never a model response. Generated
  // scripts are deterministic templates and require explicit adoption.
  const js = stripTypeScriptTypes(`(async (page, expect, test, context) => {\n${body}\n})`)
  return new Script(js, { filename: '用例脚本.ts', lineOffset: -1 }).runInThisContext() as (
    page: Page,
    assert: typeof expect,
    test: typeof base,
    context: ReturnType<Page['context']>,
  ) => Promise<void>
}
async function selectOption(page: Page, request: SelectRequest) {
  const option = await page.evaluate(findNativeChoice, request)
  if (!option) return null
  if (!option.selected) await page.locator(option.selector).selectOption({ label: option.label }, { timeout: 5000 })
  if (!(await page.evaluate(isChoiceSelected, option))) throw Error('下拉选项未生效，请检查页面是否重新加载或重置选项')
  return option
}
for (const [index, row] of cases.entries()) {
  const title = `${index + 1} · ${row.name}`
  if (row.mode === 'script') {
    base(title, async ({ page, context }) => {
      try {
        const run = compile(row.script)
        await open(page, row.url)
        await withoutModel(() => run(page, expect, base, context))
      } finally {
        await screenshot(page, index)
      }
    })
  } else if (ai && row.mode === 'yaml') {
    ai(title, async ({ page, runYaml, agentForPage }) => {
      configureAgent(await agentForPage(), (request) => selectOption(page, request))
      const save = await observeTargets(page, join(dir, `targets-${index}.json`))
      try {
        const plan = parseYaml(row.yaml)
        await open(page, row.url)
        await ai.step(`YAML · ${plan.tasks.map((task) => task.name).join('、')}（${plan.steps} 步）`, async () => {
          await runYaml(executableYaml(row.yaml))
        })
      } finally {
        save()
        await screenshot(page, index)
      }
    })
  } else if (ai) {
    ai(title, async ({ page, act, assert, agentForPage }) => {
      configureAgent(await agentForPage(), (request) => selectOption(page, request))
      const save = await observeTargets(page, join(dir, `targets-${index}.json`))
      try {
        await open(page, row.url)
        for (const step of row.steps
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)) {
          await ai.step(step, async () => {
            await act(step)
          })
        }
        await ai.step(`验证 · ${row.expected}`, async () => {
          await assert(row.expected)
        })
      } finally {
        save()
        await screenshot(page, index)
      }
    })
  }
}
