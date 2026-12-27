import type { Project, TestCase } from '../mygo'

export type CaseSection = 'cases' | 'api'
export function caseSection(row: Pick<TestCase, 'mode'>): CaseSection {
  return row.mode === 'api' ? 'api' : 'cases'
}

// The two menus share the project hierarchy. Keep empty groups available for
// new cases, but hide branches that only contain cases from the other menu.
export function sectionLibrary(projects: Project[], all: TestCase[], section: CaseSection) {
  const cases = all.filter((c) => caseSection(c) === section)
  const parents = new Map(projects.map((p) => [p.id, p.parentID]))
  const occupied = new Set([...parents.values(), ...all.map((c) => c.projectID)])
  const visible = new Set<string>()
  function include(id?: string) {
    while (id && !visible.has(id)) {
      visible.add(id)
      id = parents.get(id)
    }
  }
  for (const c of cases) include(c.projectID)
  for (const p of projects) if (!occupied.has(p.id)) include(p.id)
  return { cases, projects: projects.filter((p) => visible.has(p.id)) }
}

export function projectPath(projects: Project[], id: string) {
  return walkParents(new Map(projects.map((p) => [p.id, p])), id)
}

export function projectPaths(projects: Project[]) {
  const groups = new Map(projects.map((p) => [p.id, p]))
  return new Map(projects.map((p) => [p.id, walkParents(groups, p.id)]))
}
function walkParents(byID: Map<string, Project>, id: string) {
  const path: Project[] = []
  const seen = new Set<string>()
  for (let current = byID.get(id); current; current = byID.get(current.parentID)) {
    if (seen.has(current.id)) break
    seen.add(current.id)
    path.push(current)
  }
  return path.reverse()
}

export function projectOptions(projects: Project[], exclude = '') {
  const byID = new Map(projects.map((p) => [p.id, p]))
  return projects
    .flatMap((p) => {
      const path = walkParents(byID, p.id)
      if (path.some((group) => group.id === exclude)) return []
      return [{ value: p.id, label: path.map((group) => group.name).join(' / ') }]
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
}

export interface Branch {
  project: Project
  children: Branch[]
  cases: TestCase[]
  ids: string[]
}

// Saved rows are immutable. Replacing one case only invalidates its own text.
const searchText = new WeakMap<TestCase, string>()
function indexedText(c: TestCase) {
  let text = searchText.get(c)
  if (text === undefined) {
    text = (
      c.mode === 'api'
        ? [c.name, c.tags, c.owner, c.priority, c.url, c.api?.method, '接口测试 HTTP']
        : [c.name, c.tags, c.owner, c.priority, c.url, c.steps, c.expected, c.script, c.egoScript, c.yaml]
    )
      .join(' ')
      .toLowerCase()
    searchText.set(c, text)
  }
  return text
}
// A search includes the ancestors of matching cases and all descendants of a
// matching group. Selection works on matches, independent of expansion state.
export function projectTree(projects: Project[], cases: TestCase[], query = '', pruneEmpty = false): Branch {
  const keyword = query.trim().toLowerCase()
  const groups = new Map<string, Project[]>()
  const rows = new Map<string, TestCase[]>()
  const byID = new Set(projects.map((p) => p.id))
  for (const p of projects) {
    const parent = byID.has(p.parentID) ? p.parentID : ''
    if (!groups.has(parent)) groups.set(parent, [])
    groups.get(parent)!.push(p)
  }
  for (const c of cases) {
    const parent = c.projectID && byID.has(c.projectID) ? c.projectID : ''
    if (!rows.has(parent)) rows.set(parent, [])
    rows.get(parent)!.push(c)
  }
  const matches = (s: string) => s.toLowerCase().includes(keyword)
  const terms = keyword.split(/\s+/)
  function branch(project: Project, all: boolean): Branch {
    const children = (groups.get(project.id) ?? []).flatMap((p) => {
      const matched = all || matches(p.name)
      const child = branch(p, matched)
      return (matched && !pruneEmpty) || child.ids.length || child.children.length ? [child] : []
    })
    const selected = (rows.get(project.id) ?? []).filter((c) => {
      if (all) return true
      const text = indexedText(c)
      return terms.every((term) => text.includes(term))
    })
    const ids = [...children.flatMap((child) => child.ids), ...selected.map((c) => c.id)]
    return { project, children, cases: selected, ids }
  }
  return branch({ id: '', name: '', parentID: '' }, !keyword)
}

export function readCollapsed(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}
