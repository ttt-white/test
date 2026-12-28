// Test 工作台入口 http://192.168.20.247/，把整份文件粘贴到「Playwright 脚本」。
// 命令行运行 node scripts/create-workstation.mjs。每次成功运行都会新增一条人工工位。

async function createWorkstation(page, expect, step) {
  const wait = { timeout: 15_000 }
  const button = (name) => page.getByRole('button', { name })
  const title = page.getByRole('heading', { name: '新建工位', exact: true })

  await step('进入基础数据 → 工位', async () => {
    if (!page.url().includes('#/mdm/machine/workstation/index')) {
      const entry = page.getByText('基础数据', { exact: true }).filter({ visible: true })
      await entry.scrollIntoViewIfNeeded({ timeout: 120_000 })
      await entry.click(wait)
      // 顶部可能保留同名标签页，只点「机器」分组里的工位。
      const machines = page
        .locator('ul, ol, [role="list"], [role="menu"]')
        .filter({ has: page.getByText('机器台账', { exact: true }) })
      await machines.getByText('工位', { exact: true }).filter({ visible: true }).click(wait)
    }
    await expect(button(/新建工位$/)).toBeVisible(wait)
  })

  await step('打开新建工位表单', async () => {
    await button(/新建工位$/).click()
    await expect(title).toBeVisible(wait)
  })

  async function choose(label, value) {
    const box = page.getByRole('combobox', { name: label })
    await box.press('ArrowDown')
    // 限定在展开的下拉框中，避免点到左侧同名工位组。
    const popup = page.locator('[class*="select-dropdown"]:visible, [class*="select-tree-dropdown"]:visible')
    await popup.getByText(value, { exact: true }).last().click(wait)
    await expect(box).toHaveAttribute('aria-expanded', 'false', wait)
  }

  await step('选择人工工位、默认工位组和通用工种', async () => {
    await choose('工位类型', '人工')
    await expect(button(/请选择关联机器/)).toBeHidden()
    await choose('所属工位组', '默认')
    await choose('工种', '通用')
  })

  // 编号和名称是表单必填项，每次运行即时生成，供本次提交和回查使用。
  const suffix = Date.now()
  const code = 'GW' + suffix
  const name = '测试工位' + suffix
  await step('填写必填信息，核对工位顺序', async () => {
    const numberField = page.getByRole('textbox', { name: /工位编号/ })
    const nameField = page.getByRole('textbox', { name: /工位名称$/ })
    await numberField.fill(code)
    await nameField.fill(name)
    await expect(numberField).toHaveValue(code)
    await expect(nameField).toHaveValue(name)
    await expect(page.getByRole('spinbutton', { name: /工位顺序/ })).toHaveValue('0')
  })

  await step('提交新建工位', async () => {
    console.log('本次工位编号', code)
    await button(/^确\s*定$/).click()
    await expect(title, '新建表单未关闭，请检查校验提示').toBeHidden(wait)
  })

  await step('按本次编号查询并核对新工位', async () => {
    await page.getByRole('textbox', { name: '工位名称/编号' }).fill(code)
    await button(/查\s*询$/).click()
    const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: code, exact: true }) })
    await expect(row).toHaveCount(1, wait)
    await expect(page.getByText(/^共\s*1\s*条记录$/)).toBeVisible(wait)
    for (const value of [name, '人工', '默认', '启用', '0']) {
      await expect(row.getByRole('cell', { name: value, exact: true })).toBeVisible(wait)
    }
  })
}

if (typeof page !== 'undefined') {
  await createWorkstation(page, expect, (title, run) => test.step(title, run))
} else {
  const { chromium, expect: check } = await import('@playwright/test')
  const browser = await chromium.launch({ headless: false })
  try {
    const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
    tab.setDefaultTimeout(15_000)
    await tab.goto('http://192.168.20.247/', { waitUntil: 'domcontentloaded' })
    console.log('如出现登录页，请在两分钟内完成登录。')
    await createWorkstation(tab, check, async (title, run) => {
      console.log(title)
      await run()
    })
  } finally {
    await browser.close()
  }
}
