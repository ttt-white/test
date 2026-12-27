// Fixed browser equivalents of the example actions. User scripts are never evaluated.
const bench = document.querySelector('#workbench')
const run = bench.querySelector('#run')
const tabs = bench.querySelectorAll('.files button')
const panels = bench.querySelectorAll('.case')
const activePanel = () => bench.querySelector('.case:not([hidden])')
for (const button of tabs) {
  button.disabled = false
  button.addEventListener('click', () => {
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(button === tab))
    for (const panel of panels) panel.hidden = panel.id !== button.getAttribute('aria-controls')
  })
}

function formSteps() {
  const form = bench.querySelector('#demo-form')
  form.reset()
  const { project, environment, preview } = form.elements
  return [
    () => {
      project.value = 'Test'
      return project.value
    },
    () => {
      environment.value = '预发布'
      return environment.value
    },
    () => {
      form.querySelector('button').click()
      return 'click'
    },
    () => preview.value,
  ]
}

function orderSteps(url) {
  let response
  let order
  return [
    async () => {
      response = await fetch(url, { signal: AbortSignal.timeout(10000) })
      return response.status
    },
    async () => {
      order = await response.json()
      return order.code
    },
    () => order.data.id,
    () => order.data.status,
  ]
}

const pause = () =>
  new Promise((resolve) => setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 360))
run.hidden = false
run.addEventListener('click', async () => {
  if (run.getAttribute('aria-disabled') === 'true') return
  const panel = activePanel()
  const steps = panel.querySelectorAll('li')
  const summary = panel.querySelector('.summary')
  const message = panel.querySelector('.reason')
  const lines = panel.querySelectorAll('.code-line')
  const actions = panel.id === 'form' ? formSteps() : orderSteps(panel.querySelector('.target').href)
  const label = run.querySelector('span')
  run.setAttribute('aria-disabled', 'true')
  label.textContent = '运行中…'
  for (const tab of tabs) tab.disabled = true
  for (const step of steps) step.dataset.state = 'pending'
  for (const line of lines) line.removeAttribute('data-state')
  panel.dataset.state = 'running'
  summary.textContent = '运行中'
  message.hidden = true
  for (const [i, step] of steps.entries()) {
    const line = lines[Number(step.dataset.line) - 1]
    step.dataset.state = line.dataset.state = 'running'
    const sample = step.querySelector('samp')
    const expected = JSON.parse(sample.dataset.expected)
    await pause()
    try {
      const actual = await actions[i]()
      sample.textContent = String(actual)
      if (actual !== expected) {
        message.textContent = '预期 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual)
      } else {
        step.dataset.state = 'passed'
        line.removeAttribute('data-state')
        continue
      }
    } catch {
      sample.textContent = '—'
      message.textContent = '未能读取示例数据，请检查网络后重新运行。'
    }
    message.hidden = false
    step.dataset.state = line.dataset.state = 'failed'
    break
  }
  panel.dataset.state = message.hidden ? 'passed' : 'failed'
  summary.textContent = message.hidden ? steps.length + '/' + steps.length + ' 通过' : '运行失败'
  label.textContent = '运行示例'
  run.removeAttribute('aria-disabled')
  for (const tab of tabs) tab.disabled = false
})
