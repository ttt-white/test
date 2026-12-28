import type { Agent, AiActProgressData } from '@midscene/core'
import { test } from '@playwright/test'
import { useNativeSelect, type NativeChoice, type SelectRequest } from './native-select'

// Only forward numeric counters and fixed messages. The SDK events may also
// contain screenshots, model output, action arguments or private page data.
export function configureAgent(agent: Agent, select: (request: SelectRequest) => Promise<NativeChoice | null>) {
  agent.addProgressListener(async ({ scope, phase, data }) => {
    if (scope !== 'aiAct' || phase !== 'plan_thinking') return
    const { planIndex, planLimit } = data as AiActProgressData
    if (!planIndex || !planLimit) return
    const count = planIndex - 1
    if (count > 0) test.info().annotations.push({ type: 'workbench:replan' })
    if (count > 0 && (count % 5 === 0 || count === planLimit)) {
      const progress = Number.isFinite(planLimit)
        ? count + '/' + planLimit + ' 轮' + (count === planLimit ? '，本次仍未完成将停止该步骤' : '')
        : '第 ' + count + ' 轮'
      await test.step('AI 重新规划 · ' + progress, async () => {})
    }
  })
  useNativeSelect(agent, async (request) => {
    const option = await select(request)
    if (option) await test.step('原生下拉选择 · 已核对选项「' + option.label + '」', async () => {})
    return option
  })
}
