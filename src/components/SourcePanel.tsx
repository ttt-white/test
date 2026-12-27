import { desktop } from '@/desktop'
import type { CaseResult } from '@/mygo'
import { lazy, Suspense } from 'react'

const SourceDiagnosis = lazy(() => import('./SourceDiagnosis'))

export function SourcePanel({ runID, item }: { runID: string; item: CaseResult }) {
  if (!desktop || item.status !== 'failed' || !item.sourceDetails) return null
  return (
    <Suspense fallback={null}>
      <SourceDiagnosis key={runID + ':' + item.id} runID={runID} caseID={item.id} details={item.sourceDetails} />
    </Suspense>
  )
}
