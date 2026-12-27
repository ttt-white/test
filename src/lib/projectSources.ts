import type { Project, SourceRule, Workspace } from '../mygo'

export type SourceSettings = Workspace['sources']

// Resolve the entire tree in one pass, including groups outside the current
// web/API filter. An explicit disabled rule also ends inheritance.
export function sourceScopes(projects: Project[], settings: SourceSettings) {
  const result = new Map<string, { name: string; id: string; rule: SourceRule } | null>()
  if (!settings) return result
  const groups = new Map(projects.map((g) => [g.id, g]))
  for (const project of projects) {
    let current: Project | undefined = project
    const chain: string[] = []
    while (current && !result.has(current.id)) {
      const rule = settings[current.id]
      if (rule && (rule.mode === 'off' || rule.mode === 'own')) {
        result.set(current.id, { name: current.name, id: current.id, rule })
        break
      }
      result.set(current.id, null)
      chain.push(current.id)
      current = groups.get(current.parentID)
    }
    for (const id of chain) result.set(id, (current && result.get(current.id)) || null)
  }
  return result
}

export type SourceScopes = ReturnType<typeof sourceScopes>
export function sourceScopeLabel(scopes: SourceScopes, id: string) {
  const scope = scopes.get(id)
  if (!scope) return ''
  const prefix = scope.id === id ? '本组' : '继承「' + scope.name + '」'
  if (scope.rule.mode === 'off') return prefix + '已停用源码排查'
  return [prefix, scope.rule.auto ? '失败后自动排查' : '手动排查', scope.rule.folders.map((f) => f.alias).join('、')].join(' · ')
}
