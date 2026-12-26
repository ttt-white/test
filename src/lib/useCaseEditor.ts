import type { LoginChange, Run, TestCase, Workspace } from '@/mygo'
import { caseSection, sectionLibrary, type CaseSection } from './projects'
import { isEqual } from 'es-toolkit/predicate'
import { useCallback, useMemo, useState } from 'react'

export function useCaseEditor(lib: Workspace, section: CaseSection) {
  const { cases, projects } = useMemo(() => sectionLibrary(lib.projects, lib.cases, section), [lib.projects, lib.cases, section])
  const [editing, setDraft] = useState<TestCase | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const [pinned, setPinned] = useState('')
  // Never serialize credentials into case drafts or navigation state.
  const [login, setLogin] = useState<LoginChange | null>(null)
  const draft = editing ?? cases[0] ?? null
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
      setDraft(rows.find((c) => c.id === selected[0]) ?? rows[0] ?? null)
      setChecked(selected)
      setPinned(run?.id ?? '')
    },
    [section],
  )
  return { cases, projects, draft, setDraft, login, setLogin, checked, setChecked, dirty, pinned, setPinned, restore }
}

