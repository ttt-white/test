import type { Project, TestCase } from '../mygo'

export function projectPath(projects: Project[], id: string) {
  return walkParents(new Map(projects.map((p) => [p.id, p])), id)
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

// A search includes the ancestors of matching cases and all descendants of a
// matching group. Selection works on matches, independent of expansion state.
export function projectTree(projects: Project[], cases: TestCase[], query = ''): Branch {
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
  function branch(project: Project, all: boolean): Branch {
    const children = (groups.get(project.id) ?? []).flatMap((p) => {
      const matched = all || matches(p.name)
      const child = branch(p, matched)
      return matched || child.ids.length || child.children.length ? [child] : []
    })
    const selected = (rows.get(project.id) ?? []).filter(
      (c) => all || [c.name, c.url, c.steps, c.expected, c.script, c.egoScript, c.yaml].some(matches),
    )
    const ids = [...children.flatMap((child) => child.ids), ...selected.map((c) => c.id)]
    return { project, children, cases: selected, ids }
  }
  return branch({ id: '', name: '', parentID: '' }, !keyword)
}

export function readCollapsed(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem('midscene.collapsedProjects') || '[]')
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}
