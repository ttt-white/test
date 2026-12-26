import { apiPending } from '@/lib/api'
import { host } from '@/desktop'
import type { Branch } from '@/lib/projects'
import { cn } from '@/lib/utils'
import type { CaseResult, TestCase } from '@/mygo'
import { Ellipsis, Plus } from 'lucide-react'
import type { ProjectAction } from './ProjectDialog'
import { Status } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'

interface Props {
  apiOnly: boolean
  root: Branch
  current: string | undefined
  checked: Set<string>
  select: (ids: string[], value: boolean) => void
  recent: Map<string, CaseResult>
  collapsed: string[]
  toggle: (id: string) => void
  request: (row: TestCase) => void
  newCase: (id: string) => void
  manage: (action: ProjectAction) => void
  saving: boolean
  busy: boolean
}

export function CaseTree({
  apiOnly,
  root,
  current,
  checked,
  select,
  recent,
  collapsed,
  toggle,
  request,
  newCase,
  manage,
  saving,
  busy,
}: Props) {
  function entries(branch: Branch, depth: number): React.ReactNode {
    // Preserve a usable name column on narrow screens, even for very deep trees.
    const style = { paddingLeft: 'min(' + (12 + depth * 13) + 'px, 33%)' }
    return (
      <>
        {branch.children.map((child) => {
          const { project: p, ids } = child
          const count = ids.filter((id) => checked.has(id)).length
          const open = !collapsed.includes(p.id)
          const running = ids.filter((id) => recent.get(id)?.status === 'running').length
          return (
            <div key={p.id} className="project-branch">
              <div className="project-row" data-project={p.id} style={style}>
                <Checkbox
                  aria-label={'选择项目组' + p.name}
                  disabled={!ids.length}
                  checked={count > 0 && count === ids.length}
                  indeterminate={count > 0 && count < ids.length}
                  onCheckedChange={(value) => select(ids, value)}
                />
                <button className="project-toggle" aria-expanded={open} title={p.name} onClick={() => toggle(p.id)}>
                  <strong>{p.name}</strong>
                  <span className={cn(running && 'text-primary')}>
                    {running ? running + ' 运行中' : count ? count + '/' + ids.length : ids.length}
                  </span>
                </button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={'在' + p.name + '中新建子组'}
                  title="新建子组"
                  disabled={saving || busy}
                  onClick={() => manage({ type: 'new', parentID: p.id })}
                >
                  <Plus />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={'管理项目组' + p.name}
                  title="管理项目组"
                  disabled={saving || busy}
                  onClick={() => manage({ type: 'edit', project: p })}
                >
                  <Ellipsis />
                </Button>
              </div>
              {open &&
                (child.children.length || child.cases.length ? (
                  entries(child, depth + 1)
                ) : (
                  <button className="empty-group" disabled={saving} onClick={() => newCase(p.id)}>
                    {apiOnly ? '在此组新建接口' : '在此组新建用例'}
                  </button>
                ))}
            </div>
          )
        })}
        {branch.cases.map((row) => {
          const result = recent.get(row.id)
          const space = result?.status === 'running' && result.egoSpace
          const pending = apiPending(row)
          const mode =
            row.mode === 'api'
              ? (row.api?.method ?? 'HTTP')
              : row.mode === 'script'
                ? '脚本'
                : row.mode === 'yaml'
                  ? 'YAML'
                  : 'AI'
          return (
            <div key={row.id} data-case={row.id} className={cn('case-row', current === row.id && 'active')} style={style}>
              <Checkbox
                aria-label={'选择' + row.name}
                checked={checked.has(row.id)}
                onCheckedChange={(value) => select([row.id], value)}
              />
              <button
                className="case-link"
                aria-current={current === row.id ? 'true' : undefined}
                title={
                  row.name +
                  ' · ' +
                  mode +
                  ' · ' +
                  (row.mode === 'api' ? row.url.split('?')[0] : host(row.url)) +
                  (pending ? ' · ' + pending : '')
                }
                disabled={saving}
                onClick={() => request(row)}
              >
                <strong>{row.name}</strong>
                {space ? (
                  <small className="text-primary">空间 {space}</small>
                ) : (
                  <small className={row.mode === 'api' ? 'api-method' : undefined} data-method={mode}>
                    {mode}
                  </small>
                )}
                {pending ? <small className="api-needed">待补充</small> : result && <Status compact status={result.status} />}
              </button>
            </div>
          )
        })}
      </>
    )
  }
  return entries(root, 0)
}
