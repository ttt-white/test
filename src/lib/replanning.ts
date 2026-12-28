export type ReplanningInput = { mode: string; rounds: string }

export function replanningInput(limit?: number): ReplanningInput {
  if (limit == null) return { mode: 'auto', rounds: '' }
  return limit === 0 ? { mode: 'unlimited', rounds: '' } : { mode: 'custom', rounds: String(limit) }
}

// Missing means inherit, zero means explicitly unlimited. Never silently
// turn a mistyped custom value into an uncapped run.
export function readReplanning({ mode, rounds }: ReplanningInput) {
  if (mode === 'auto') return undefined
  if (mode === 'unlimited') return 0
  return mode === 'custom' && /^[1-9]\d*$/.test(rounds) && Number.isSafeInteger(Number(rounds)) ? Number(rounds) : null
}

export function replanningLabel(limit?: number) {
  return limit == null ? '自动' : limit === 0 ? '不限轮次' : limit + ' 轮'
}

// Older services cannot save a workspace-wide cap. Keep only a numeric
// trial preference in the desktop window while such a service is connected.
const legacyKey = 'midscene.trial.replanningLimit'
export function legacyTrialLimit(storage: Pick<Storage, 'getItem'>) {
  const value = storage.getItem(legacyKey)
  if (value === '0') return 0
  return readReplanning({ mode: 'custom', rounds: value ?? '' }) ?? undefined
}

export function saveLegacyTrialLimit(storage: Pick<Storage, 'setItem' | 'removeItem'>, limit?: number) {
  if (limit == null) storage.removeItem(legacyKey)
  else storage.setItem(legacyKey, String(limit))
}
