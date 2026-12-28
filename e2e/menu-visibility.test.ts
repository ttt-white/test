import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { revealMenuEntry } from './menu-visibility.ts'

const pageHTML = `<style>
  body {margin: 0; height: 2000px}
  #rail {width: 76px; height: 140px; overflow-y: auto; scroll-behavior: smooth}
  ul {list-style: none; padding: 0; margin: 0}
  li {height: 68px}
  main {position: absolute; left: 100px; top: 0; height: 140px; overflow: auto}
</style>
<div id="rail"><ul>
  <li>工作台</li><li>报表中心</li><li><button>基础数据</button></li><li>配置中心</li>
</ul></div>
<main><div style="height: 800px"></div><span>其他内容</span></main>`

await test('reveal a clipped navigation item before AI without clicking or scrolling the dashboard', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent(pageHTML)
  await page.evaluate(() => {
    document.addEventListener('click', () => document.body.setAttribute('data-clicked', 'yes'))
  })
  const position = () =>
    page.evaluate(() => [scrollY, document.querySelector('main')!.scrollTop, document.querySelector('#rail')!.scrollTop])
  const inView = () =>
    page.getByText('基础数据', { exact: true }).evaluate((el) => {
      const target = el.getBoundingClientRect()
      const rail = document.querySelector('#rail')!.getBoundingClientRect()
      return target.top >= rail.top && target.bottom <= rail.bottom
    })
  assert.equal(await inView(), false)
  assert.equal(await revealMenuEntry(page, '进入基础数据'), true)
  assert.equal(await inView(), true)
  assert.deepEqual((await position()).slice(0, 2), [0, 0])
  assert.equal(await revealMenuEntry(page, '进入基础数据'), false)
  assert.equal(await revealMenuEntry(page, '请点击左侧菜单中的「工作台」。'), true)
  assert.equal(await page.locator('body').getAttribute('data-clicked'), null)

  await page.setContent(pageHTML)
  for (const step of ['点击报表中心', '点击其他内容', '进入基础数据并点击工位', '在表单中填写基础数据', '点击不存在']) {
    assert.equal(await revealMenuEntry(page, step), false)
  }
  for (const html of [
    pageHTML + '<a>基础数据</a>',
    pageHTML.replace('<button>', '<button disabled>'),
    pageHTML.replace('<ul>', '<ul aria-hidden="true">'),
  ]) {
    await page.setContent(html)
    assert.equal(await revealMenuEntry(page, '点击基础数据'), false)
    assert.deepEqual(await position(), [0, 0, 0])
  }
  await page.setContent(pageHTML.replace('基础数据', '加载中'))
  await page.evaluate(() => {
    setTimeout(() => {
      document.querySelector('button')!.textContent = '基础数据'
    }, 70)
  })
  assert.equal(await revealMenuEntry(page, '打开「基础数据」'), true)
  assert.equal(await inView(), true)
})
