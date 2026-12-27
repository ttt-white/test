import { desktop, running } from '@/desktop'
import { Workbench, type HistoryPage, type RecentResults, type Run } from '@/mygo'
import { useEffect, useState } from 'react'

const empty: HistoryPage = { rows: [], total: 0, offset: 0, limit: 30 }
const emptyResults: RecentResults = { cases: [], suites: [], latestID: '' }
type OnError = (error: unknown) => void
// A run can be inspected from the editor, history and analysis at the same
// time. Coalesce those requests and keep only a small number of completed
// details. An index refresh, cleanup or completion invalidates the snapshot.
const details = new Map<string, Promise<Run>>()
let cacheRevision = 0
function invalidate(revision: number) {
  if (revision && revision !== cacheRevision) {
    details.clear()
    cacheRevision = revision
  }
}
function readDetail(id: string, revision: number) {
  invalidate(revision)
  const existing = details.get(id)
  if (existing) {
    details.delete(id)
    details.set(id, existing)
    return existing
  }
  const request = Workbench.runDetail(id)
  if (details.size >= 8) details.delete(details.keys().next().value!)
  details.set(id, request)
  const forget = () => {
    if (details.get(id) === request) details.delete(id)
  }
  void request.then((run) => {
    if (running(run.status)) forget()
  }, forget)
  return request
}
export function useRecent(revision: number, onError: OnError, enabled = true) {
  const [results, setResults] = useState(emptyResults)
  useEffect(() => {
    if (!desktop || !enabled) return
    invalidate(revision)
    let stale = false
    void Workbench.recentResults()
      .then((r) => {
        if (!stale) setResults(r)
      })
      .catch((e) => {
        if (!stale) onError(e)
      })
    return () => {
      stale = true
    }
  }, [revision, onError, enabled])
  return results
}
export function useRunDetail(id: string, revision: number, onError: OnError) {
  const [detail, setDetail] = useState<{ id: string; run: Run | null }>()
  useEffect(() => {
    if (!desktop || !id) return
    let stale = false
    void readDetail(id, revision)
      .then((r) => {
        if (!stale) setDetail({ id, run: r })
      })
      .catch((e) => {
        if (!stale) {
          setDetail({ id, run: null })
          onError(e)
        }
      })
    return () => {
      stale = true
    }
  }, [id, revision, onError])
  return detail?.id === id ? detail.run : undefined
}
export function useHistoryPage(revision: number, onError: OnError, testsOnly = false, baselineFor = '', enabled = true) {
  const [page, setPage] = useState(empty)
  const [query, setQuery] = useState({ offset: 0, anchor: '' })
  useEffect(() => {
    if (!desktop || !enabled) return
    let stale = false
    void Workbench.historyPage({ ...query, testsOnly, baselineFor })
      .then((p) => {
        if (!stale) setPage(p)
      })
      .catch((e) => {
        if (!stale) onError(e)
      })
    return () => {
      stale = true
    }
  }, [query, revision, testsOnly, baselineFor, onError, enabled])
  function locate(anchor: string) {
    setQuery({ offset: 0, anchor })
  }
  function paginate(offset: number) {
    setQuery({ offset, anchor: '' })
  }
  return { page, locate, paginate }
}
export interface Paging {
  page: Pick<HistoryPage, 'limit' | 'total' | 'offset'>
  paginate: (offset: number) => void
}
