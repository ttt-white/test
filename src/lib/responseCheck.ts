// Observe the request made by the UI, without sending another HTTP request.
export interface ResponseCheck {
  trigger: string
  method: string
  path: string
  status: string
  field: string
  target: string
}
export const observedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

export function responseCheckCode(form: ResponseCheck) {
  const { method, status } = form
  const trigger = form.trigger.trim(),
    path = form.path.trim(),
    field = form.field.trim(),
    target = form.target.trim()
  if (!trigger || !target || !path || !field) throw Error('请填写点击元素、请求路径、响应字段和页面元素')
  if (!observedMethods.includes(method) || !/^[1-5][0-9]{2}$/.test(status)) throw Error('请检查请求方法和预期状态码')
  if (!path.startsWith('/') || path.startsWith('//') || /[?#\\\r\n]/.test(path))
    throw Error('请填写以 / 开头的同站点路径，省略域名、查询参数和锚点')
  const keys = field.replace(/\[([0-9]+)\]/g, '.$1').split('.')
  if (keys.some((key) => !/^[\p{L}\p{N}_$-]+$/u.test(key))) throw Error('请使用 data.list[0].name 形式的字段路径')
  // Encode user input as string literals. Keep response values out of assertion errors.
  const literal = JSON.stringify
  return [
    "await test.step('验证网页与接口响应一致', async () => {",
    '  const site = new URL(page.url()).origin',
    '  const [response] = await Promise.all([',
    '    page.waitForResponse(r => {',
    '      const url = new URL(r.url())',
    '      return url.origin === site && url.pathname === ' +
      literal(new URL(path, 'https://example.invalid').pathname) +
      ' && r.request().method() === ' +
      literal(method),
    '    }, { timeout: 15000 }),',
    '    page.locator(' + literal(trigger) + ').click(),',
    '  ])',
    '  expect(response.status()).toBe(' + status + ')',
    '  let value = await response.json()',
    '  for (const key of ' + literal(keys) + ') {',
    "    expect(value !== null && typeof value === 'object' && Object.hasOwn(value, key), '未找到响应字段').toBe(true)",
    '    value = value[key]',
    '  }',
    "  expect(['string', 'number', 'boolean'].includes(typeof value), '请指定文本、数字或布尔字段').toBe(true)",
    '  const output = page.locator(' + literal(target) + ')',
    '  await expect(output).toBeVisible()',
    "  await expect.poll(async () => (await output.innerText()).trim() === String(value).trim(), { message: '页面文本与响应字段不一致' }).toBe(true)",
    '})',
  ].join('\n')
}
