import type { TokenBudget } from '@/mygo'

export function TokenUsage({ budget }: { budget: TokenBudget }) {
  const reached = budget.used >= budget.limit
  const near = budget.used >= budget.limit * 0.8
  return (
    <p className={near ? 'change-warning' : 'console-hint'} role={near ? 'alert' : undefined}>
      {reached ? '已达到每月提醒额度。' : near ? '已用到每月提醒额度的 80% 以上。' : ''}
      本月已记录 {budget.used.toLocaleString()} / {budget.limit.toLocaleString()} Token。
      {budget.missing > 0 ? '另有 ' + budget.missing + ' 次执行未记录用量。' : ''}仅提醒，不限制执行。
    </p>
  )
}
