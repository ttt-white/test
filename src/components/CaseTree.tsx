import { duration, host } from '@/desktop'
import { apiPending } from '@/lib/apiSummary'
import type { Branch } from '@/lib/projects'
import { sourceScopeLabel, type SourceScopes } from '@/lib/projectSources'
import { cn } from '@/lib/utils'
import type { CaseResult, SearchHit, TestCase } from '@/mygo'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Ellipsis, FolderCode, Play, Plus } from 'lucide-react'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import type { ProjectAction } from './ProjectDialog'
import { Status } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'

interface Props {
  scopes: SourceScopes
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
  run: (ids: string[]) => void
  destination: SearchHit | undefined
  saving: boolean
  busy: boolean
  filter: string
}
type Node = { key: string; depth: number } & (
  { type: 'group'; branch: Branch; open: boolean } | { type: 'case'; row: TestCase } | { type: 'empty'; parent: string }
)
function flatten(root: Branch, collapsed: string[]) {
  const result: Node[] = []
  const closed = new Set(collapsed)
  function visit(branch: Branch, depth: number) {
    for (const child of branch.children) {
      const id = child.project.id,
        open = !closed.has(id)
      result.push({ type: 'group', key: 'project-' + id, depth, branch: child, open })
      if (open) {
        if (!child.children.length && !child.cases.length)
          result.push({ type: 'empty', key: 'new-' + id, depth: depth + 1, parent: id })
        else visit(child, depth + 1)
      }
    }
    for (const row of branch.cases) result.push({ type: 'case', key: 'case-' + row.id, depth, row })
  }
  visit(root, 0)
  return result
}
const itemHeight = 32
const estimateSize = () => itemHeight
const rowsPerPage = 10
const savedScroll = new Map<string, number>()
// display:none has no scroll range. A search may land in the editor first
// on a narrow window, so wait until the tree has a layout before locating it.
function whenVisible(el: HTMLElement, callback: () => void) {
  if (el.clientHeight) return callback()
  const observer = new ResizeObserver(() => {
    if (!el.clientHeight) return
    observer.disconnect()
    callback()
  })
  observer.observe(el)
  return () => observer.disconnect()
}
export const CaseTree = memo(function CaseTree({
  scopes,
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
  run,
  saving,
  busy,
  destination,
  filter,
}: Props) {
  'use no memo'
  const viewport = useRef<HTMLDivElement>(null)
  const nodes = useMemo(() => flatten(root, collapsed), [root, collapsed])
  const virtual = nodes.length > 80
  const scrollKey = (apiOnly ? 'api' : 'web') + ':' + filter
  const getItemKey = useCallback((index: number) => nodes[index]!.key, [nodes])
  // TanStack Virtual mutates this instance on scroll. Read it inside this
  // uncompiled component and never pass it through a memoized child.
  // oxlint-disable-next-line react/incompatible-library
  const windowed = useVirtualizer({
    count: nodes.length,
    getScrollElement: () => viewport.current,
    estimateSize,
    getItemKey,
    overscan: 6,
    enabled: virtual,
  })
  const focusRow = useCallback(
    (index: number) => {
      const el = viewport.current
      if (!el || index < 0 || index >= nodes.length) return
      if (virtual) windowed.scrollToIndex(index, { align: 'auto' })
      const focus = () => {
        const target = el.querySelector<HTMLButtonElement>(
          '[data-list-index="' + index + '"] :is(.project-toggle,.case-link,.empty-group)',
        )
        if (!target) return false
        target.scrollIntoView({ block: 'nearest' })
        target.focus({ preventScroll: true })
        return true
      }
      if (!focus())
        requestAnimationFrame(() => {
          if (!focus()) requestAnimationFrame(focus)
        })
    },
    [nodes.length, virtual, windowed],
  )
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    let offset = savedScroll.get(scrollKey) ?? 0
    const remember = () => {
      if (el.clientHeight) offset = el.scrollTop
    }
    const stop = whenVisible(el, () => {
      el.scrollTop = offset
    })
    el.addEventListener('scroll', remember)
    return () => {
      stop?.()
      el.removeEventListener('scroll', remember)
      if (savedScroll.size >= 32 && !savedScroll.has(scrollKey)) savedScroll.delete(savedScroll.keys().next().value!)
      savedScroll.set(scrollKey, offset)
    }
  }, [scrollKey])
  const visited = useRef<SearchHit | undefined>(undefined)
  useLayoutEffect(() => {
    if (!destination || visited.current === destination) return
    const key = destination.kind === 'case' ? 'case-' + destination.caseId : 'project-' + destination.projectId
    const index = nodes.findIndex((n) => n.key === key)
    if (index < 0) return
    const el = viewport.current
    if (!el) return
    return whenVisible(el, () => {
      visited.current = destination
      focusRow(index)
    })
  }, [destination, nodes, focusRow])
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    const row = target.closest<HTMLElement>('[data-list-index]')
    if (!row || event.metaKey || event.ctrlKey || event.altKey) return
    const index = Number(row.dataset['listIndex'])
    const node = nodes[index]
    if (!node) return
    const next: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: nodes.length - 1,
      PageDown: index + rowsPerPage,
      PageUp: index - rowsPerPage,
    }
    if (event.key in next) {
      event.preventDefault()
      focusRow(Math.min(nodes.length - 1, Math.max(0, next[event.key]!)))
    } else if (node.type === 'group' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      if (node.open === (event.key === 'ArrowLeft')) toggle(node.branch.project.id)
      else if (node.open) focusRow(index + 1)
    }
  }
  function entry(node: Node, index: number, top?: number) {
    const style = { paddingLeft: 'min(' + (10 + node.depth * 13) + 'px, 28%)' }
    const position =
      top === undefined
        ? undefined
        : {
            position: 'absolute' as const,
            top: 0,
            left: 0,
            width: '100%',
            height: itemHeight,
            transform: 'translateY(' + top + 'px)',
          }
    const wrapper = { style: position, 'data-list-index': index }
    if (node.type === 'empty')
      return (
        <div key={node.key} {...wrapper}>
          <button className="empty-group" style={style} disabled={saving} onClick={() => newCase(node.parent)}>
            {apiOnly ? '在此组新建接口' : '在此组新建用例'}
          </button>
        </div>
      )
    if (node.type === 'group') {
      const { project: p, ids } = node.branch
      const scope = scopes.get(p.id)
      const sourceTitle = sourceScopeLabel(scopes, p.id)
      let count = 0,
        running = 0
      for (const id of ids) {
        if (checked.has(id)) count++
        if (recent.get(id)?.status === 'running') running++
      }
      return (
        <div key={node.key} {...wrapper} className="project-branch">
          <div className="project-row" data-project={p.id} style={style}>
            <Checkbox
              aria-label={'选择项目组' + p.name}
              disabled={!ids.length}
              checked={count > 0 && count === ids.length}
              indeterminate={count > 0 && count < ids.length}
              onCheckedChange={(value) => select(ids, value)}
            />
            <button
              className="project-toggle"
              aria-expanded={node.open}
              title={[p.name, sourceTitle].filter(Boolean).join(' · ')}
              onClick={() => toggle(p.id)}
            >
              <strong>{p.name}</strong>
              {scope?.rule.mode === 'own' && (
                <FolderCode className="text-primary size-3.5 shrink-0" aria-label={sourceTitle} role="img" />
              )}
              <span className={cn(running && 'text-primary')}>
                {running ? running + ' 运行中' : count ? count + '/' + ids.length : ids.length}
              </span>
            </button>
            {!apiOnly && (
              <Button
                className="tree-run"
                size="icon-xs"
                variant="ghost"
                aria-label={'运行项目组' + p.name}
                title="运行当前组内匹配的用例"
                disabled={saving || busy || !ids.length}
                onClick={() => run(ids)}
              >
                <Play />
              </Button>
            )}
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
        </div>
      )
    }
    const { row } = node
    const result = recent.get(row.id),
      space = result?.status === 'running' && result.egoSpace,
      pending = apiPending(row)
    const mode =
      row.mode === 'api' ? (row.api?.method ?? 'HTTP') : row.mode === 'script' ? '脚本' : row.mode === 'yaml' ? 'YAML' : 'AI'
    return (
      <div key={node.key} {...wrapper}>
        <div data-case={row.id} className={cn('case-row', current === row.id && 'active')} style={style}>
          <Checkbox
            aria-label={'选择' + row.name}
            checked={checked.has(row.id)}
            onCheckedChange={(value) => select([row.id], value)}
          />
          <button
            className="case-link"
            aria-current={current === row.id ? 'true' : undefined}
            title={[
              row.name,
              mode,
              row.mode === 'api' ? row.url.split('?')[0] : host(row.url),
              pending,
              result?.duration ? duration(result.duration) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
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
            {!apiOnly && !!result?.duration && <small className="tree-duration">{duration(result.duration)}</small>}
            {pending ? <small className="api-needed">待补充</small> : result && <Status compact status={result.status} />}
          </button>
          {!apiOnly && (
            <Button
              className="tree-run"
              size="icon-xs"
              variant="ghost"
              title="仅运行此用例"
              aria-label={'运行用例 ' + row.name}
              disabled={saving || busy}
              onClick={() => run([row.id])}
            >
              <Play />
            </Button>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="case-rows project-tree" ref={viewport} onKeyDown={keyboard}>
      {virtual ? (
        <div style={{ position: 'relative', height: windowed.getTotalSize() }}>
          {windowed.getVirtualItems().map((item) => entry(nodes[item.index]!, item.index, item.start))}
        </div>
      ) : (
        nodes.map((node, i) => entry(node, i))
      )}
    </div>
  )
})
