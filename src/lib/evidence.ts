import type { CaseResult, Run } from '../mygo'

// Older services can have a usable replay without a generated flag.
export function canReadDraft(run: Run, item: CaseResult) {
  if (run.smoke || run.browser === 'api' || item.mode === 'script') return false
  if (run.source === 'trial' && (run.status !== 'passed' || item.status !== 'passed' || item.mode !== 'ai')) return false
  return (
    !!item.generated || (run.replay && item.status === 'passed' && (!item.mode || item.mode === 'ai' || item.mode === 'yaml'))
  )
}

export function failedStep(item: CaseResult) {
  if (item.status !== 'failed' || !item.failedStep) return undefined
  const step = item.steps[item.failedStep - 1]
  if (step?.status !== 'failed') return undefined
  return { step, index: item.failedStep }
}
// A duplicate below the last screenshot can make that screenshot look like
// the cause of the failure. Keep distinct case errors and legacy messages.
export function separateCaseError(item: CaseResult) {
  return !!item.error && (!!item.api || failedStep(item)?.step.error !== item.error)
}
// Seek relative to the recording clock, not the enclosing run's start.
export function evidenceOffset(item: CaseResult) {
  const failure = failedStep(item)
  const origin = item.videoStarted || item.steps[0]?.at
  if (!failure || !origin || !failure.step.at) return undefined
  return Math.max(0, (failure.step.at + (failure.step.duration ?? 0) - origin) / 1000 - 3)
}

// A failed row takes precedence even while other data rows are in flight.
export function batchResults(cases: CaseResult[]) {
  const rank: Record<string, number> = { failed: 5, running: 4, pending: 3, passed: 1 }
  const results = new Map<string, CaseResult>()
  for (const row of cases) {
    const id = row.baseID || row.id
    const prev = results.get(id)
    if (!prev || (rank[row.status] ?? 2) > (rank[prev.status] ?? 2)) results.set(id, row)
  }
  return results
}
