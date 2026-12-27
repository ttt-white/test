import type { LoginChange, Run, TestCase, Workspace } from '@/mygo'
import { isEqual } from 'es-toolkit/predicate'
import { useCallback, useMemo, useState } from 'react'
import { caseSection, sectionLibrary, type CaseSection } from './projects'

function syncDataset(draft: TestCase | null, datasets: Workspace['datasets']) {
  if (!draft?.datasetID) return draft
  const row = datasets?.find((d) => d.id === draft.datasetID)
  return row && row.data !== draft.data ? { ...draft, data: row.data } : draft
}

export function useCaseEditor(lib: Workspace, section: CaseSection) {
  const { cases, projects } = useMemo(() => sectionLibrary(lib.projects, lib.cases, section), [lib.projects, lib.cases, section])
  const [{ item: editing, session }, setEditing] = useState<{ item: TestCase | null; session: number }>({
    item: null,
    session: 0,
  })
  const [checked, setChecked] = useState<string[]>([])
  // null means the user explicitly chose a case with no results. An empty
  // string follows the section's latest batch on startup.
  const [pinned, setPinned] = useState<string | null>('')
  // Never serialize credentials into case drafts or navigation state.
  const [login, setLogin] = useState<LoginChange | null>(null)
  // Distinguish two consecutive new drafts (both have an empty id). Delayed
  // saves and async editor tools may only update the session that started them.
  const openDraft = useCallback((item: TestCase | null) => {
    setEditing((state) => ({ item, session: state.session + 1 }))
    setLogin(null)
  }, [])
  const setDraft = useCallback(
    (item: TestCase) => {
      setEditing((state) => (state.session === session ? { item, session } : state))
    },
    [session],
  )
  const draft = useMemo(() => syncDataset(editing ?? cases[0] ?? null, lib.datasets), [editing, cases, lib.datasets])
  function savedDraft(submitted: TestCase, saved: TestCase) {
    setEditing((state) => {
      if (state.session !== session) return state
      const changed = state.item && state.item !== editing
      if (submitted !== draft) {
        // Duplicating a case must not discard further edits to the original.
        return changed ? state : { item: saved, session: session + 1 }
      }
      if (!changed || !state.item) return { item: saved, session }
      // Keep server-assigned fields and only replay edits made during the save.
      const item = { ...saved }
      for (const key of Object.keys(submitted) as (keyof TestCase)[]) {
        if (!(key in state.item)) delete item[key]
      }
      for (const key of Object.keys(state.item) as (keyof TestCase)[]) {
        if (state.item[key] !== submitted[key]) Object.assign(item, { [key]: state.item[key] })
      }
      return { item, session }
    })
    setLogin((current) => (current === login ? null : current))
  }
  const byID = useMemo(() => new Map(cases.map((c) => [c.id, c])), [cases])
  const focused = byID.get(draft?.id ?? '')
  const dirty = useMemo(
    () => Boolean(draft && (login || !focused || (draft !== focused && !isEqual(draft, focused)))),
    [draft, focused, login],
  )
  const restore = useCallback(
    (data: Workspace, run?: Run) => {
      const rows = data.cases.filter((c) => caseSection(c) === section)
      const ids = new Set(rows.map((c) => c.id))
      const selected = run && !run.smoke ? [...new Set(run.cases.map((c) => c.baseID || c.id))].filter((id) => ids.has(id)) : []
      openDraft(rows.find((c) => c.id === selected[0]) ?? rows[0] ?? null)
      setChecked(selected)
      setPinned(run?.id ?? '')
    },
    [section, openDraft],
  )
  return {
    cases,
    projects,
    draft,
    session,
    openDraft,
    setDraft,
    savedDraft,
    login,
    setLogin,
    checked,
    setChecked,
    dirty,
    pinned,
    setPinned,
    restore,
  }
}
