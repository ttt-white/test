// Executed only in the opt-in MyGo test shell, never bundled into the app.
export async function testWindow(fresh) {
  const find = (query) => document.querySelector(query)
  const button = (name) => Array.from(document.querySelectorAll('button')).find((el) => el.textContent.trim() === name)
  async function waitFor(test, note) {
    const start = performance.now()
    while (!test()) {
      if (performance.now() - start > 4500) throw Error(note + ' · ' + (find('.global-error')?.textContent || 'timeout'))
      await new Promise((resolve) => setTimeout(resolve, 35))
    }
  }
  function fill(query, value) {
    const el = find(query)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }))
  }
  await waitFor(() => find(fresh ? '#case-steps' : '.cm-content') && find('.runtime-indicator.needs-install'), 'native bootstrap')
  if (fresh) {
    // Exercise the actual MyGo service and bindings without opening a file
    // chooser or requesting access to the machine's real projects.
    find('[aria-label="管理项目组默认项目"]').click()
    await waitFor(() => button('独立配置'), 'source folder editor')
    button('独立配置').click()
    await waitFor(() => button('添加源码文件夹') && find('#source-auto'), 'native source controls')
    button('停用排查').click()
    await waitFor(() => !button('添加源码文件夹'), 'source permission disabled')
    button('保存更改').click()
    await waitFor(() => !find('.project-dialog') && find('.project-toggle[title*="已停用源码排查"]'), 'save source rule')
    find('[aria-label="在默认项目中新建子组"]').click()
    await waitFor(() => find('.source-settings')?.textContent.includes('继承「默认项目」 · 已停用'), 'inherited rule')
    button('取消').click()
    await waitFor(() => !find('.project-dialog'), 'close source settings')
  }
  find('.runtime-indicator').click()
  await waitFor(() => button('官方下载') && button('安装缺失组件')?.disabled, 'Node download entry')
  if (/Windows NT/i.test(navigator.userAgent)) {
    if (!find('.search-launch')?.title.includes('Ctrl K') || !find('[aria-label="Microsoft Edge"]'))
      throw Error('Windows components')
    find('[aria-label="Node.js 详情"]').click()
    await waitFor(() => find('#runtime-node')?.textContent.includes('node.exe'), 'Windows Node picker')
  }
  if (fresh) {
    find('nav [aria-label="运行设置"]').click()
    await waitFor(() => button('跟随系统')?.getAttribute('aria-pressed') === 'true', 'system appearance')
    button('深色').click()
    button('青绿').click()
    const root = document.documentElement
    await waitFor(() => root.classList.contains('dark') && root.dataset.palette === 'teal', 'dark teal palette')
    if (localStorage.getItem('midscene.theme') !== 'dark' || localStorage.getItem('midscene.palette') !== 'teal')
      throw Error('native appearance preferences')
    find('[aria-label="使用帮助"]').click()
    await waitFor(() => find('.guide-dialog iframe')?.contentDocument?.querySelector('#setup'), 'offline Chinese manual')
    const guide = find('.guide-dialog iframe').contentDocument.documentElement
    await waitFor(() => guide.classList.contains('dark') && guide.dataset.palette === 'teal', 'manual appearance')
    find('.guide-dialog [data-slot="dialog-close"]').click()
    await waitFor(() => !find('.guide-dialog'), 'close manual')
    find('[aria-label="切换到浅色"]').click()
    await waitFor(() => button('浅色')?.getAttribute('aria-pressed') === 'true' && root.dataset.palette === 'teal', 'quick theme')
    button('恢复默认').click()
    await waitFor(
      () => button('跟随系统')?.getAttribute('aria-pressed') === 'true' && root.dataset.palette === 'blue',
      'reset theme',
    )
    find('nav [aria-label="接口测试"]').click()
    await waitFor(() => find('[aria-label="独立接口"]'), 'HTTP view')
    find('[aria-label="独立接口"]').click()
    await waitFor(() => button('导入接口') && button('新建'), 'HTTP tools')
    if (find('.global-error')) throw Error(find('.global-error').textContent)
    return 'passed'
  }
  find('nav [aria-label="端到端测试"]').click()
  await waitFor(() => button('新建'), 'new case')
  button('新建').click()
  await waitFor(() => find('#case-steps'), 'AI editor')
  fill('#case-name', '原生窗口临时用例')
  fill('#case-url', 'https://fixture.invalid/')
  fill('#case-steps', '打开页面')
  fill('#case-expected', '内容正确')
  await waitFor(() => find('#case-name').value === '原生窗口临时用例', 'draft')
  button('保存').click()
  await waitFor(
    () => find('.case-link[aria-current] strong')?.textContent === '原生窗口临时用例' && !find('.unsaved'),
    'no-Node save',
  )
  find('[aria-label="删除用例"]').click()
  await waitFor(() => button('确认移除'), 'confirm removal')
  button('确认移除').click()
  await waitFor(
    () => document.querySelectorAll('.case-link').length === 2 && !find('.project-tree').textContent.includes('原生窗口临时用例'),
    'cleanup',
  )
  find('nav [aria-label="运行历史"]').click()
  await waitFor(() => find('.history-entry') && find('.step-log')?.textContent.includes('既有步骤'), 'history')
  // Exercise the exact Worker URL scheme used by the desktop renderer.
  const worker = new Worker(new URL('/assets/__WORKER_FILE__', location.href), { type: 'module' })
  try {
    await new Promise((resolve, reject) => {
      const frame = new ImageData(2, 1),
        baseline = new ImageData(2, 1)
      frame.data[0] = 64
      worker.onmessage = ({ data }) =>
        data.count === 1 && data.frame.data[0] === 246 ? resolve() : reject(Error('wrong pixel count'))
      worker.onerror = () => reject(Error('native screenshot Worker failed'))
      worker.postMessage({ frame, baseline, threshold: 16 }, [frame.data.buffer, baseline.data.buffer])
    })
  } finally {
    worker.terminate()
  }
  return 'passed'
}
