import { deleteProject, desktop, errorText, moveCases, saveProject } from '@/desktop'
import { sourceScopeLabel, type SourceScopes, type SourceSettings } from '@/lib/projectSources'
import { projectOptions } from '@/lib/projects'
import { Workbench, type Project, type SourceRule, type Workspace } from '@/mygo'
import { useState } from 'react'
import { ProjectSources } from './ProjectSources'
import { Message, Picker } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Field, FieldLabel } from './ui/field'
import { Input } from './ui/input'

export type ProjectAction =
  { type: 'new'; parentID: string } | { type: 'edit' | 'wrap' | 'delete'; project: Project } | { type: 'move'; ids: string[] }

interface Props {
  sources: SourceSettings
  scopes: SourceScopes
  action: ProjectAction
  projects: Project[]
  setAction: (action: ProjectAction | null) => void
  refresh: () => Promise<Workspace>
  onComplete: (id: string, data: Workspace) => void
  onNewCase: (id: string) => void
  canDelete: boolean
}

const titles = { new: '新建项目组', edit: '管理项目组', wrap: '新建父级', move: '移动用例', delete: '删除空组？' }
export function ProjectDialog({
  action,
  sources,
  scopes,
  projects,
  setAction,
  refresh,
  onComplete,
  onNewCase,
  canDelete,
}: Props) {
  const project = 'project' in action ? action.project : null
  const [name, setName] = useState(action.type === 'edit' ? action.project.name : '')
  const [parent, setParent] = useState(action.type === 'new' ? action.parentID : project?.parentID || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const moving = action.type === 'move'
  const deleting = action.type === 'delete'
  const editing = action.type === 'edit'
  const original = editing ? sources?.[project!.id] : undefined
  const [rule, setRule] = useState<SourceRule>(original ?? { mode: 'inherit', auto: true, folders: [] })
  const options = [{ value: 'root', label: moving ? '未分组' : '顶层' }, ...projectOptions(projects, editing ? project!.id : '')]
  async function commit() {
    if (busy || (!moving && !deleting && !name.trim())) return
    setBusy(true)
    try {
      let id = parent
      if (action.type === 'move') await moveCases(action.ids, parent)
      else if (action.type === 'delete') await deleteProject(action.project.id)
      else {
        const row = { id: editing ? project!.id : '', name, parentID: parent }
        const wrap = action.type === 'wrap' ? action.project.id : ''
        const saved =
          desktop && (original || rule.mode !== 'inherit')
            ? await Workbench.saveProjectSources(row, wrap, rule)
            : await saveProject(row, wrap)
        id = saved.id
      }
      onComplete(id, await refresh())
      setAction(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) setAction(null)
      }}
    >
      <DialogContent className="project-dialog">
        <DialogHeader>
          <DialogTitle>{action.type === 'new' && action.parentID ? '新建子组' : titles[action.type]}</DialogTitle>
          <DialogDescription>
            {action.type === 'move'
              ? '将选中的 ' + action.ids.length + ' 条用例移到同一项目组，保留运行历史和网站账号。'
              : deleting
                ? '将删除空组「' + project!.name + '」和组内的接口覆盖清单。'
                : action.type === 'wrap'
                  ? '新组将成为「' + action.project.name + '」的直接父级，组内内容保持不变。'
                  : editing
                    ? '可以修改名称或更换父级。移动时会一并保留所有子组和用例。'
                    : '选择父级可以继续嵌套项目组。'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void commit()
          }}
        >
          {!deleting && !moving && (
            <Field>
              <FieldLabel htmlFor="project-name">项目组名称</FieldLabel>
              <Input
                id="project-name"
                autoComplete="off"
                placeholder="例如，订单管理"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          )}
          {!deleting && action.type !== 'wrap' && (
            <Field>
              <span className="text-[13px] font-medium">{moving ? '目标项目组' : '父级项目组'}</span>
              <Picker
                label={moving ? '目标项目组' : '父级项目组'}
                value={parent || 'root'}
                options={options}
                onChange={(v) => setParent(v === 'root' ? '' : v)}
              />
            </Field>
          )}
          {desktop && !moving && !deleting && (
            <ProjectSources rule={rule} onChange={setRule} parent={parent} scopes={scopes} busy={busy} setBusy={setBusy} />
          )}
          {desktop && moving && <p className="console-hint">{sourceScopeLabel(scopes, parent) || '目标项目组未关联源码'}</p>}
          {editing && project && (
            <div className="flex flex-wrap gap-1">
              <Button variant="outline" type="button" size="sm" disabled={busy} onClick={() => onNewCase(project.id)}>
                组内新建用例
              </Button>
              <Button
                variant="outline"
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => setAction({ type: 'wrap', project })}
              >
                新建父级
              </Button>
              <Button
                variant="ghost"
                type="button"
                size="sm"
                className="text-destructive"
                disabled={busy || !canDelete}
                title={canDelete ? '删除空组' : '请先移出组内的用例和子组'}
                onClick={() => setAction({ type: 'delete', project })}
              >
                删除空组
              </Button>
            </div>
          )}
          {error && <Message>{error}</Message>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setAction(null)}>
              取消
            </Button>
            <Button
              type="submit"
              variant={deleting ? 'destructive' : 'default'}
              size="sm"
              disabled={busy || (!moving && !deleting && !name.trim())}
            >
              {deleting ? '确认删除' : moving ? '确认移动' : editing ? '保存更改' : '创建'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
