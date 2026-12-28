import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { findNativeChoice, isChoiceSelected, parseSelectStep, useNativeSelect } from './native-select.ts'
import { planningLimit } from './settings.ts'

await test('only intercept a complete single selection instruction', () => {
  assert.deepEqual(parseSelectStep('在 Dropdown (select) 中选择 Two'), { field: 'Dropdown (select)', option: 'Two' })
  assert.deepEqual(parseSelectStep('请从 城市下拉选择框 里选中「北京」。'), { field: '城市下拉选择框', option: '北京' })
  assert.deepEqual(parseSelectStep('在下拉框选择 “New York”'), { field: '下拉框', option: 'New York' })
  for (const text of [
    '在搜索框中输入 Two',
    '在菜单中选择 Two，再点击确定',
    '在菜单中选择 Two 并提交',
    '点击下拉框',
    '在下拉框内选择',
    '在下拉框中选择 Two\n点击提交',
  ])
    assert.equal(parseSelectStep(text), null)
})

await test('no match falls back once, no retries on a failed or canceled selection', async () => {
  let original = 0,
    inspected = 0
  const agent = {
    act: async (_prompt: string, _options?: { abortSignal?: AbortSignal }) => {
      original++
      return undefined
    },
    recordToReport: async () => {
      throw Error('unexpected log')
    },
  }
  useNativeSelect(agent, async (request) => {
    inspected++
    if (request.option === 'disabled') throw Error('已禁用')
    return null
  })
  await agent.act('在城市中选择北京')
  await agent.act('点击提交')
  await assert.rejects(agent.act('在城市中选择 disabled'), /已禁用/)
  await assert.rejects(agent.act('在城市中选择北京', { abortSignal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(inspected, 2)
  assert.equal(original, 2)
})

await test('planning limits use the same override order as model configuration', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-config-'))
  const cwd = process.cwd(),
    env = process.env
  t.after(() => {
    process.chdir(cwd)
    process.env = env
    rmSync(dir, { recursive: true, force: true })
  })
  process.chdir(dir)
  process.env = { MIDSCENE_MODEL_NAME: 'test' }
  assert.equal(planningLimit(), undefined)
  writeFileSync('.env', 'MIDSCENE_REPLANNING_CYCLE_LIMIT=10')
  writeFileSync('.env.local', 'MIDSCENE_REPLANNING_CYCLE_LIMIT=25')
  assert.equal(planningLimit(), 25)
  process.env.MIDSCENE_REPLANNING_CYCLE_LIMIT = '3'
  assert.equal(planningLimit(), 3)
  process.env.MIDSCENE_REPLANNING_CYCLE_LIMIT = 'unlimited'
  assert.equal(planningLimit(), Number.POSITIVE_INFINITY)
  for (const value of ['0', '1.5', '-2', 'NaN', '9007199254740992']) {
    process.env.MIDSCENE_REPLANNING_CYCLE_LIMIT = value
    assert.throws(planningLimit, /正整数/)
  }
  process.env.MIDSCENE_REPLANNING_CYCLE_LIMIT = ''
  assert.equal(planningLimit(), undefined)
  process.env.MIDSCENE_REPLANNING_CYCLE_LIMIT = 'unlimited'
  delete process.env.MIDSCENE_MODEL_NAME
  assert.equal(planningLimit(), undefined)
})

await test('native selector checks visible labels and verifies the actual result', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const menu = '<label>城市<select id="city"><option value="1">上海</option><option value="2">北京</option></select></label>'
  const find = (field = '城市', option = '北京') => page.evaluate(findNativeChoice, { field, option })
  await page.setContent(menu)
  const choice = await find('城市下拉框')
  assert.deepEqual(choice, { selector: '#city', label: '北京', value: '2', selected: false })
  assert.equal(await page.evaluate(isChoiceSelected, choice), false)
  await page.locator(choice.selector).selectOption({ label: choice.label })
  assert.equal(await page.evaluate(isChoiceSelected, choice), true)
  assert.equal((await find())?.selected, true)
  assert.equal(await find('城市', '北'), null)
  for (const html of [
    menu + menu,
    menu.replace('<select', '<select multiple'),
    '<div style="opacity:0">' + menu + '</div>',
    '<div role="combobox">城市</div>',
    menu.replace('城市', '省份'),
  ]) {
    await page.setContent(html)
    assert.equal(await find(), null)
  }
  await page.setContent(menu + '<input list="other">')
  assert.equal(await find('下拉框'), null)
  await page.setContent(menu.replace('<select', '<select disabled'))
  await assert.rejects(find(), /禁用/)
  await page.setContent(menu.replace('value="2"', 'disabled value="2"'))
  await assert.rejects(find(), /禁用/)
  await page.setContent(menu.replace('上海', '北京'))
  await assert.rejects(find(), /同名/)
  await page.setContent('<span id="label">城市</span><select aria-labelledby="label"><option>北京</option></select>')
  assert.equal((await find())?.selected, true)
})
