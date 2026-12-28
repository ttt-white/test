import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { revealMenuEntry, revealRequest, revealTarget } from './menu-visibility.ts'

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

await test('reveal offscreen controls, labeled fields and plain positive checks on both axes', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
  await page.setContent(
    '<style>body{margin:0;height:3500px}section{margin-top:1280px;overflow:auto;width:350px;height:150px}article{width:1500px;height:950px;padding:0.1px} button{margin:640px 0 0 1000px} footer{position:absolute;top:3150px}</style>' +
      '<input placeholder="收件人"><section><article><button onclick="throw Error()">确认提交</button></article></section><footer>已保存</footer>',
  )
  const inView = (selector: string) =>
    page.locator(selector).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
    })
  assert.equal(await revealMenuEntry(page, '请点击页面底部的「确认提交」按钮。'), true)
  assert.ok(await inView('button'))
  assert.ok(await page.locator('section').evaluate((el) => el.scrollLeft > 0 && el.scrollTop > 0 && window.scrollY > 0))
  assert.equal(await revealMenuEntry(page, '请点击「确认提交」按钮'), false)
  assert.ok(await revealMenuEntry(page, '在「收件人」输入框中填写 张三'))
  assert.ok(await inView('input'))
  assert.equal(await page.locator('input').inputValue(), '')
  assert.ok(await revealTarget(page, revealRequest('页面显示「已保存」', true)!))
  assert.ok(await inView('footer'))
  for (const check of [
    '弹窗不再显示错误',
    '页面没有「下一步」',
    '不可见',
    '根据页面上的可见结果，确认以下目标已达成。点击「保存」',
  ])
    assert.equal(revealRequest(check, true), undefined)
})

await test('bounded search renders lazy targets, restores misses, and leaves ambiguous controls alone', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 600, height: 360 } })
  await page.setContent('<main style="height:180px;overflow:auto"><div style="height:1200px"></div></main>')
  await page.evaluate(() => {
    const main = document.querySelector('main')!
    main.addEventListener('scroll', () => {
      if (main.scrollTop < 250 || main.querySelector('button')) return
      main.firstElementChild!.innerHTML = '<button style="margin-top:600px">加载更多</button>'
    })
  })
  assert.ok(await revealMenuEntry(page, '点击「加载更多」'))
  const position = () => page.locator('main').evaluate((el) => el.scrollTop)
  const before = await position()
  assert.ok(before > 400)
  assert.equal(await revealMenuEntry(page, '点击「确实没有」'), false)
  assert.equal(await position(), before)
  await page.locator('main').evaluate((el) => {
    el.appendChild(document.createElement('button')).textContent = '加载更多'
  })
  assert.equal(await revealMenuEntry(page, '点击「加载更多」'), false)
  assert.equal(await position(), before)
})

await test('reveal same-origin framed controls in nested and outer viewports, ignore foreign frames', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
  await page.route('**/*', (route) =>
    route.fulfill({
      contentType: 'text/html;charset=utf-8',
      body:
        new URL(route.request().url()).pathname === '/'
          ? '<!doctype html><div style="height:1200px"></div><iframe id="primary" src="/inside"></iframe><iframe id="foreign" src="https://other.invalid/inside"></iframe>'
          : '<!doctype html><div style="height:1000px"></div><button onclick="document.title=1">立即保存</button>',
    }),
  )
  await page.goto('https://demo.invalid/')
  assert.ok(await revealMenuEntry(page, '点击立即保存按钮'))
  assert.ok(await page.evaluate(() => scrollY > 0))
  assert.ok(
    await page
      .frameLocator('#primary')
      .locator('button')
      .evaluate((el) => scrollY > 0 && el.getBoundingClientRect().bottom <= innerHeight && !document.title),
  )
  assert.equal(
    await page
      .frameLocator('#foreign')
      .locator('button')
      .evaluate(() => scrollY),
    0,
  )
  assert.equal(revealRequest('首屏显示「立即保存」', true), undefined)
  assert.equal(revealRequest('页面不应该出现「立即保存」', true), undefined)
})

await test('expose a target obscured by a sticky toolbar and the actual target inside a tall iframe', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 600, height: 360 } })
  await page.setContent(
    '<!doctype html><style>body{margin:0;height:3000px}header{position:sticky;top:0;background:#ddd;height:64px;z-index:2}</style><header>操作栏</header><div style="height:800px"></div><button>保存单据</button>',
  )
  await page.evaluate(() => window.scrollTo(0, 850))
  const hit = () =>
    page.locator('button').evaluate((node) => {
      const r = node.getBoundingClientRect()
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.localName
    })
  assert.equal(await hit(), 'header')
  assert.ok(await revealMenuEntry(page, '点击「保存单据」'))
  assert.equal(await hit(), 'button')
  await page.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html;charset=utf-8',
      body:
        new URL(r.request().url()).pathname === '/'
          ? '<iframe id="long" src="/detail" height="2000"></iframe>'
          : '<div style="height:1780px"></div><button>确认审批</button>',
    }),
  )
  await page.goto('http://form.invalid/')
  assert.ok(await revealMenuEntry(page, '点击「确认审批」'))
  const box = await page.frameLocator('#long').locator('button').boundingBox()
  assert.ok(box && box.y >= 0 && box.y + box.height <= 360)
})
