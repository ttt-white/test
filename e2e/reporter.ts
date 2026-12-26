import type { Reporter, TestCase, TestError, TestResult, TestStep } from '@playwright/test/reporter'
import { readFileSync, renameSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { explainFailure } from './failures'

const inputs: { mode: string }[] = JSON.parse(readFileSync(join(process.env.WB_DIR!, 'input.json'), 'utf8'))
function describeFailure(error?: TestError) {
  const message = explainFailure(stripVTControlCharacters(error?.message ?? error?.value ?? ''))
  if (message.includes("Executable doesn't exist")) return '未安装 Chromium，请运行 pnpm exec playwright install chromium'
  if (message.includes('net::ERR_')) return '页面加载失败，' + message.match(/net::ERR_[A-Z0-9_]+/)?.[0]
  if (message.includes('页面返回 HTTP')) return message.slice(0, 150)
  const timeout = message.match(/Test timeout of (\d+)ms/)
  if (timeout) return '用例超时，已达到 ' + Number(timeout[1]) / 1000 + ' 秒限制'
  if (/\b(401|403)\b/.test(message)) return '模型鉴权失败，请检查 API 密钥和权限'
  if (/\b429\b/.test(message)) return '模型请求受到限制，请检查额度或稍后重试'
  const key = process.env.MIDSCENE_MODEL_API_KEY
  const clean = key ? message.replaceAll(key, '[已隐藏]') : message
  return (
    clean
      .replace(/(Bearer\s+|sk-)[a-zA-Z0-9._-]+/gi, '[已隐藏]')
      .split('\n')
      .filter(Boolean)
      .slice(0, 3)
      .join(' ')
      .slice(0, 500) || '测试失败，请查看报告'
  )
}

function send(type: string, test?: TestCase, extra: Record<string, unknown> = {}) {
  const index = Number(test?.title.split(' · ')[0] ?? 1) - 1
  writeSync(3, JSON.stringify({ type, index, ...extra }) + '\n')
}

function operation(title: string) {
  const names: Record<string, string> = {
    Fill: '填写输入框',
    Press: '按键',
    Click: '点击',
    Hover: '悬停',
    Check: '勾选',
    Uncheck: '取消勾选',
    'Select option': '选择下拉选项',
    Screenshot: '保存截图',
    Evaluate: '执行页面脚本',
    'Wait for timeout': '等待',
    Type: '输入文字',
    'Go to': '打开网页',
  }
  const assertion = title.match(/^Expect "(not )?(\w+)"/)
  if (assertion) {
    const labels: Record<string, string> = {
      toBeChecked: '选中状态',
      toBeVisible: '可见性',
      toHaveText: '文本',
      toContainText: '包含文本',
      toHaveClass: '样式类',
      toHaveCSS: '样式属性',
      toHaveCount: '元素数量',
      toBeNull: '空值',
      toHaveValue: '控件值',
      toHaveURL: '页面网址',
      toHaveTitle: '页面标题',
    }
    return '验证 · ' + (assertion[1] ? '非' : '') + (labels[assertion[2]] ?? assertion[2])
  }
  return names[title.split(' "')[0]] ?? title.replace(/".*?"/g, '…')
}

export default class WorkbenchReporter implements Reporter {
  // If the owning service dies, stop the runner as well as its workers. Never
  // retry a case whose last action may already have reached the site.
  onBegin() {
    const owner = Number(process.env.WB_OWNER_PID)
    if (!owner) return
    const timer = setInterval(() => {
      if (process.ppid === owner) return
      clearInterval(timer)
      process.kill(process.pid, 'SIGINT')
    }, 800)
    timer.unref()
  }
  onTestBegin(test: TestCase, result: TestResult) {
    const egoSpace = process.env.WB_BROWSER === 'ego' ? result.parallelIndex + 1 : undefined

    if (process.env.WB_HEADLESS !== 'true')
      send('step', test, {
        text: egoSpace
          ? 'ego lite · 空间 ' + egoSpace
          : process.env.WB_BROWSER === 'chrome'
            ? '可视化 · Chrome 稳定版 · 临时配置'
            : '可视化 · Chromium · 临时配置',
      })
  }
  onStepBegin(test: TestCase, _result: TestResult, step: TestStep) {
    if (step.parent && !/^(?:原生下拉选择|AI 重新规划) · /.test(step.title)) return
    const index = Number(test.title.split(' · ')[0]) - 1
    if (step.category === 'test.step') send('step', test, { text: step.title })
    else if (inputs[index]?.mode === 'script' && ['pw:api', 'expect'].includes(step.category))
      send('step', test, { text: operation(step.title) })
  }
  onTestEnd(test: TestCase, result: TestResult) {
    // Playwright finalizes attachments during fixture teardown, including failures.
    const recording = result.attachments.find((item) => item.name === 'video' && item.path)?.path
    if (recording) {
      const index = Number(test.title.split(' · ')[0]) - 1
      try {
        renameSync(recording, join(process.env.WB_DIR!, `case-${index}.webm`))
      } catch {
        send('step', test, { text: '录屏保存失败' })
      }
    }
    const status =
      result.status === 'passed' ? 'passed' : ['interrupted', 'skipped'].includes(result.status) ? 'canceled' : 'failed'
    const videoStarted = Number(result.annotations.find((a) => a.type === 'workbench:video-start')?.description) || 0
    send('end', test, {
      status,
      duration: result.duration,
      videoStarted,
      text: status === 'failed' ? describeFailure(result.error) : '',
    })
  }
  onError(error: TestError) {
    send('error', undefined, { text: describeFailure(error) })
  }
}
