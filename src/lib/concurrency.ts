export const workerOptions = [1, 2, 3, 4] as const
export const workerKeys = { chromium: 'midscene.workers', ego: 'midscene.ego.workers' }

// The old shared setting defaults to one. Keep it for Chromium only, so
// switching to ego lite never silently inherits a sequential Chromium run.
export function readWorkerLimits(storage: Pick<Storage, 'getItem'>) {
  function read(key: string, fallback: number) {
    const value = Number(storage.getItem(key))
    return workerOptions.find((n) => n === value) ?? fallback
  }
  return { chromium: read(workerKeys.chromium, 1), ego: read(workerKeys.ego, 4) }
}

export function batchPlan(count: number, limit: number) {
  const workers = Math.min(limit, Math.max(1, count))
  if (count <= 1) return { workers, label: '运行 1 条' }
  if (workers === 1) return { workers, label: `顺序运行 ${count} 条` }
  return {
    workers,
    label: workers === count ? `并行运行 ${count} 条` : `运行 ${count} 条 · 并行 ${workers} 条`,
  }
}
