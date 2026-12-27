import { errorText } from '@/desktop'
import type { SourceScopes } from '@/lib/projectSources'
import { Workbench, type SourceFolder, type SourceRule, type SourceVersion } from '@/mygo'
import { AlertCircle, CheckCircle2, FolderCode, FolderOpen, Plus, RefreshCw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Message, Segment } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Field, FieldLabel, FieldLegend, FieldSet } from './ui/field'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import '@/styles/project-sources.css'

interface Props {
  rule: SourceRule
  parent: string
  scopes: SourceScopes
  onChange: (rule: SourceRule) => void
  busy: boolean
  setBusy: (busy: boolean) => void
}

export function ProjectSources({ rule, parent, scopes, onChange, busy, setBusy }: Props) {
  const [error, setError] = useState('')
  const [state, setState] = useState<Record<string, SourceVersion>>({})
  const [refresh, setRefresh] = useState(0)
  const inherited = rule.mode === 'inherit' ? scopes.get(parent) : null
  const own = rule.mode === 'own'
  const folders = own ? rule.folders : (inherited?.rule.folders ?? [])
  const ids = folders.map((f) => f.id).join(',')
  useEffect(() => {
    if (!ids) return
    let stale = false
    void Workbench.checkSourceFolders(ids.split(','))
      .then((checked) => {
        if (!stale) setState(Object.fromEntries(checked.filter((f) => f.info).map((f) => [f.id, f.info!])))
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [ids, refresh])

  function update(next: SourceFolder[]) {
    onChange({ ...rule, folders: next, mode: next.length ? 'own' : 'off' })
  }
  async function choose(replace?: SourceFolder) {
    setBusy(true)
    setError('')
    try {
      const chosen = await Workbench.chooseSourceFolders(!replace)
      if (!chosen.length) return
      const next = replace
        ? folders.map((f) => (f.id === replace.id ? { ...chosen[0]!, alias: replace.alias } : f))
        : [...folders, ...chosen]
      if (new Set(next.map((f) => f.identity)).size < next.length) throw Error('该目录已关联，请选择其他源码文件夹。')
      if (next.length > 16) throw Error('每个项目组最多关联 16 个目录。')
      update(next)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FieldSet className="source-settings">
      <FieldLegend variant="label">
        <FolderCode aria-hidden />
        关联项目源码
      </FieldLegend>
      <Segment
        label="源码关联方式"
        value={rule.mode}
        disabled={busy}
        options={[
          { value: 'inherit', label: '继承上级' },
          { value: 'own', label: '独立配置' },
          { value: 'off', label: '停用排查' },
        ]}
        onChange={(mode) => {
          setError('')
          onChange({ ...rule, mode })
        }}
      />
      {!own && (
        <p className="console-hint">
          {rule.mode === 'off'
            ? '本组及继承本组的子组暂停源码排查。保存时解除本组的目录关联，保留本机文件和历史结论。'
            : inherited
              ? '继承「' +
                inherited.name +
                '」 · ' +
                (inherited.rule.mode === 'off' ? '已停用' : inherited.rule.auto ? '失败后自动排查' : '仅手动排查')
              : '上级未关联源码。选择「独立配置」可添加本机文件夹。'}
        </p>
      )}
      {folders.map((f, i) => {
        const info = state[f.id] ?? f.info
        const ready = info?.state === '可用'
        return (
          <div className="source-directory" key={f.id}>
            {own ? (
              <div className="source-directory-edit">
                <Input
                  aria-label={'源码目录别名 ' + (i + 1)}
                  value={f.alias}
                  autoComplete="off"
                  disabled={busy}
                  maxLength={60}
                  onChange={(event) => update(folders.map((v) => (v.id === f.id ? { ...v, alias: event.target.value } : v)))}
                />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  title="重新选择文件夹"
                  aria-label={'重新选择文件夹 ' + f.alias}
                  disabled={busy}
                  onClick={() => void choose(f)}
                >
                  <FolderOpen />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  title="解除关联，保留本机文件"
                  aria-label={'解除关联 ' + f.alias}
                  disabled={busy}
                  onClick={() => update(folders.filter((v) => v.id !== f.id))}
                >
                  <X />
                </Button>
              </div>
            ) : (
              <strong>{f.alias}</strong>
            )}
            <p className="source-directory-path" title={f.path}>
              {f.path}
            </p>
            <p className="source-directory-info" data-invalid={!!info && !ready}>
              {!info ? <Spinner /> : ready ? <CheckCircle2 /> : <AlertCircle />}
              {info ? [info.state, info.kind, info.commit?.slice(0, 8), info.worktree].filter(Boolean).join(' · ') : '检查中'}
            </p>
          </div>
        )
      })}
      {(own || folders.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {own && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || folders.length >= 16}
              onClick={() => void choose()}
            >
              <Plus data-icon="inline-start" />
              添加源码文件夹
            </Button>
          )}
          {folders.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setError('')
                setState({})
                setRefresh(refresh + 1)
              }}
            >
              <RefreshCw data-icon="inline-start" />
              检查目录
            </Button>
          )}
        </div>
      )}
      {own && (
        <Field orientation="horizontal">
          <Checkbox
            id="source-auto"
            disabled={busy}
            checked={rule.auto}
            onCheckedChange={(auto) => onChange({ ...rule, auto })}
          />
          <FieldLabel htmlFor="source-auto">失败后自动在本机排查</FieldLabel>
        </Field>
      )}
      {own && <p className="console-hint">目录只保存在本机，支持前端、后端和公共库。排查只读源码，AI 分析每次发送前均需确认。</p>}
      {error && <Message>{error}</Message>}
    </FieldSet>
  )
}
