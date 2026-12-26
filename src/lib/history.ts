import { desktop } from '@/desktop'
import { Workbench, type HistoryPage, type RecentResults, type Run } from '@/mygo'
import { useEffect, useState } from 'react'

const empty: HistoryPage = { rows: [], total: 0, offset: 0, limit: 30 }
const emptyResults: RecentResults = { cases: [], suites: [], latestID: '' }
type OnError = (error: unknown) => void
export function useRecent(revision: number, onError: OnError) {
  const [results, setResults] = useState(emptyResults)
  useEffect(() => {
    if (!desktop) return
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
  }, [revision, onError])
  return results
}
export function useRunDetail(id: string, revision: number, onError: OnError) {
  const [detail, setDetail] = useState<{ id: string; run: Run | null }>()
  useEffect(() => {
    if (!desktop || !id) return
    let stale = false
    void Workbench.runDetail(id)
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
export function useHistoryPage(revision: number, onError: OnError, testsOnly = false, baselineFor = '') {
  const [page, setPage] = useState(empty)
  const [query, setQuery] = useState({ offset: 0, anchor: '' })
  useEffect(() => {
    if (!desktop) return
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
  }, [query, revision, testsOnly, baselineFor, onError])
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
