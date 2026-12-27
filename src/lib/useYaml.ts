import { useEffect, useState } from 'react'
import type { TestCase } from '@/mygo'
type Engine = typeof import('./yamlEngine')
export function useYaml(needed: boolean, onError: (e: unknown) => void) {
  const [engine, setEngine] = useState<Engine>()
  useEffect(() => {
    if (needed && !engine) void import('./yamlEngine').then(setEngine).catch(onError)
  }, [engine, needed, onError])
  return engine
}
export function localOnly(row: TestCase, engine?: Engine) {
  if (row.mode !== 'yaml') return row.mode === 'script' || row.mode === 'api'
  try {
    return !!engine && !engine.parse(row.yaml).model
  } catch {
    return false
  }
}
