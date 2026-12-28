import { dateText, desktop, errorText, versionList } from '@/desktop'
import { deleteDataset, deleteShared, saveDataset, saveShared } from '@/lib/assetMutations'
import { csvRows, editableRows, testRows } from '@/lib/data'
import { isWindows } from '@/lib/platform'
import { caseSection } from '@/lib/projects'
import { ManageRuntime } from '@/lib/runtime'
import { references } from '@/lib/sharedAssets'
import type { CaseRevision, Dataset, SharedStep, TestCase } from '@/mygo'
import { Workbench } from '@/mygo'
import '@/styles/agent.css'
import '@/styles/regression.css'
import { Check, CircleDot, FileInput, Pencil, Plus, Trash2 } from 'lucide-react'
import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import { Confirm, IconButton, Message, Picker } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'
const FlowEditor = lazy(() => import('./FlowEditor').then((m) => ({ default: m.FlowEditor })))

import type { Props } from './CaseTools'
type ToolProps = Props & { close: () => void }
function Recorder({ draft, edit, close, loginPending }: ToolProps) {
  const manage = useContext(ManageRuntime)
  const [id] = useState(() => crypto.randomUUID())
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [script, setScript] = useState('')
  const [confirm, setConfirm] = useState(false)
  const active = useRef(false)
  useEffect(
    () => () => {
      if (active.current) void Workbench.endCapture(id).catch(() => {})
    },
    [id],
  )
  const valid =
    URL.canParse(draft.url) &&
    ['https:', 'http:'].includes(new URL(draft.url).protocol) &&
    !new URL(draft.url).username &&
    !new URL(draft.url).password
  const blocked = draft.hasLogin || loginPending
  async function capture() {
    if (active.current || !valid || blocked || !desktop) return
    setError('')
    setRunning(true)
    active.current = true
    try {
      setScript(await Workbench.captureActions(id, draft.url))
    } catch (e) {
      setError(errorText(e))
    } finally {
      active.current = false
      setRunning(false)
    }
  }
  function apply() {
    edit({ ...draft, script, mode: 'script' })
    close()
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>录制网页操作</DialogTitle>
        <DialogDescription>
          在独立的 {isWindows ? 'Chrome、Edge 或 Chromium' : 'Chrome 或 Chromium'}{' '}
          窗口手动操作，关闭录制窗口或点击「结束录制」后生成可编辑的 Playwright 脚本。
        </DialogDescription>
      </DialogHeader>
      <p className="console-hint">
        记录入口站点主页面和有唯一 ID 或 data-testid 的同源一级 iframe，支持整页、弹窗和列表的横向与纵向滚动。 按 Alt
        点击添加可见或勾选断言，Alt + Shift 点击断言文本，Alt + Ctrl 点击断言数量。请补充输入值、下拉选项 value
        和预期文本。操作会真实影响目标站点。
      </p>
      {!valid ? <Message>请先填写不含账号密码的 HTTP(S) 入口网址。</Message> : <code className="setup-code">{draft.url}</code>}
      {blocked && <Message>录制窗口不使用已绑定的网站账号。请在未绑定账号的用例中录制公开页面操作。</Message>}
      {running && (
        <p className="console-actions">
          <Spinner />
          正在录制，最长 30 分钟
        </p>
      )}
      {!!script && (
        <label className="preset-field">
          录制脚本
          <Textarea className="asset-source" value={script} spellCheck={false} onChange={(e) => setScript(e.target.value)} />
        </label>
      )}
      {error && <Message>{error}</Message>}
      <DialogFooter>
        <Button variant="ghost" disabled={running} onClick={manage}>
          运行环境
        </Button>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        {running ? (
          <Button onClick={() => void Workbench.endCapture(id).catch((e) => setError(errorText(e)))}>结束录制</Button>
        ) : script ? (
          <Button onClick={() => (draft.script.trim() ? setConfirm(true) : apply())}>应用到编辑区</Button>
        ) : (
          <Button disabled={blocked || !valid} onClick={() => void capture()}>
            <CircleDot />
            开始录制
          </Button>
        )}
      </DialogFooter>
      {confirm && (
        <Confirm
          title="替换当前 Playwright 脚本？"
          description="将录制内容放入编辑区。保存和运行前请检查定位、输入值与断言。"
          action="替换脚本"
          onClose={() => setConfirm(false)}
          onConfirm={apply}
        />
      )}
    </>
  )
}
function Impact({ items }: { items: ReturnType<typeof references> }) {
  return (
    <details className="asset-impact">
      <summary>
        影响范围 · {items.cases.length} 条用例 · {items.suites.length} 个套件 · {items.review.timedIDs.length} 个定时任务
      </summary>
      <div>
        {items.cases.length === 0 && <p>没有已保存的用例引用。</p>}
        {items.cases.map((c) => (
          <p key={c.id}>
            {c.mode === 'api' ? '接口' : '网页'} · {c.name}
          </p>
        ))}
        {items.suites.map((s) => (
          <p key={s.id}>
            套件 · {s.name}
            {items.review.timedIDs.includes(s.id) ? ' · 已设置定时任务' : ''}
          </p>
        ))}
      </div>
    </details>
  )
}
function DataEditor({ draft, edit, close, workspace, refresh }: ToolProps) {
  const datasets = workspace.datasets ?? []
  const [selected, select] = useState(() => datasets.find((x) => x.id === draft.datasetID))
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState<'save' | 'delete'>()
  const [local, setLocal] = useState(() => editableRows(draft.data))
  const [source, setSource] = useState(() => editableRows(draft.data))
  const locked = !!selected && !editing
  const impact = references(workspace, selected)
  function switchTo(dataset?: Dataset) {
    if (!selected && !editing) setLocal(source)
    select(dataset)
    setSource(dataset ? editableRows(dataset.data) : local)
    setEditing(false)
    setError('')
  }
  async function write(remove = false) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      if (remove && selected) {
        await deleteDataset(selected.id)
        switchTo()
      } else {
        const saved = await saveDataset({ id: selected?.id || '', name: name.trim(), data: JSON.stringify(rows) }, impact.review)
        switchTo(saved)
      }
      await refresh()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  let rows: ReturnType<typeof testRows> = [],
    warning = ''
  try {
    if (source.trim()) rows = testRows(source)
  } catch (e) {
    warning = errorText(e)
  }
  async function load(input: File) {
    try {
      if (input.size > 512 * 1024) throw Error('文件不能超过 512 KB')
      const text = (await input.text()).replace(/^\uFEFF/, '')
      const arr = testRows(/\.csv$/i.test(input.name) ? JSON.stringify(csvRows(text)) : text)
      setSource(JSON.stringify(arr, null, 2))
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>测试数据</DialogTitle>
        <DialogDescription>
          每行数据独立执行一次。导入带表头的 CSV 或 JSON 对象数组，清空后恢复单次执行。请勿填入密码或密钥。
        </DialogDescription>
      </DialogHeader>
      <div className="console-heading">
        {editing ? (
          <label className="preset-field grow">
            共享数据集名称
            <Input autoFocus value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
          </label>
        ) : (
          <Picker
            label="数据来源"
            value={selected?.id ?? 'inline'}
            options={[
              { value: 'inline', label: '独立数据' },
              ...datasets.map((d) => ({ value: d.id, label: '共享 · ' + d.name })),
            ]}
            onChange={(id) => switchTo(datasets.find((d) => d.id === id))}
            disabled={pending}
          />
        )}
        {!editing && (
          <div className="console-actions">
            {selected && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  select(undefined)
                  setError('')
                }}
              >
                转为独立数据
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setEditing(true)
                setName(selected?.name ?? '')
                setError('')
              }}
            >
              {selected ? '编辑共享数据集' : '另存为共享数据集'}
            </Button>
            {selected && (
              <IconButton
                label="删除共享数据集"
                icon={Trash2}
                disabled={pending || !!impact.cases.length}
                onClick={() => setConfirm('delete')}
              />
            )}
          </div>
        )}
      </div>
      {selected && <Impact items={impact} />}
      {editing && (
        <p className="console-hint">
          保存后立即更新共享数据集和已引用的用例。当前编辑区需点击「应用到编辑区」并保存用例后才会建立新引用。
        </p>
      )}
      <div className="console-heading">
        <strong>共 {rows.length} 行</strong>
        <div className="console-actions">
          <input
            ref={file}
            type="file"
            hidden
            accept=".json,.csv"
            aria-label="选择测试数据"
            onChange={(event) => {
              const f = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (f) void load(f)
            }}
          />
          <Button size="sm" variant="outline" disabled={locked || pending} onClick={() => file.current?.click()}>
            <FileInput />
            导入 JSON / CSV
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSource('')
              setError('')
            }}
            disabled={locked || pending || !source}
          >
            清空
          </Button>
        </div>
      </div>
      <Textarea
        className="asset-source"
        spellCheck={false}
        aria-label="JSON 测试数据"
        readOnly={locked || pending}
        value={source}
        onChange={(e) => {
          setSource(e.target.value)
          setError('')
        }}
        placeholder={'[\n  {"keyword": "苹果"},\n  {"keyword": "柠檬"}\n]'}
      />
      {rows[0] && <p className="console-hint">数据列 · {Object.keys(rows[0]).join('、')}</p>}
      <p className="console-hint">
        {draft.mode === 'api' ? (
          <>
            应用后按行发送请求。把 <code>{'{{data.id}}'}</code> 写入路径参数、查询参数、表单文本或 JSON
            字符串值。运行前会逐行检查，每条写入都可能修改数据。
          </>
        ) : (
          <>
            AI 和 YAML 操作可使用 <code>{'{{data.keyword}}'}</code>，Playwright 和 ego lite 脚本通过 <code>data.keyword</code>{' '}
            读取当前行。
          </>
        )}
        CSV 值均为文本。超长编号请用字符串。
      </p>
      {(warning || error) && <Message>{error || warning}</Message>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={() => (editing ? switchTo(selected) : close())}>
          取消
        </Button>
        {editing ? (
          <Button
            disabled={pending || !!warning || !name.trim() || !rows.length}
            onClick={() => (selected && impact.cases.length ? setConfirm('save') : void write())}
          >
            {pending && <Spinner />}保存共享数据集
          </Button>
        ) : (
          <Button
            disabled={pending || !!warning || !!error}
            onClick={() => {
              const next = { ...draft }
              if (selected) next.datasetID = selected.id
              else delete next.datasetID
              if (rows.length) next.data = selected?.data ?? JSON.stringify(rows)
              else delete next.data
              if (next.mode === 'api' && next.api) next.api = { ...next.api, dataDriven: !!next.data }
              edit(next)
              close()
            }}
          >
            应用到编辑区
          </Button>
        )}
      </DialogFooter>
      {confirm && selected && (
        <Confirm
          title={confirm === 'delete' ? '删除共享数据集「' + selected.name + '」？' : '更新共享数据集「' + selected.name + '」？'}
          description={
            confirm === 'delete'
              ? '仅可删除没有被引用的共享数据集。'
              : '将同步更新 ' + impact.cases.length + ' 条用例，影响 ' + impact.suites.length + ' 个套件。历史结果保持原样。'
          }
          action={confirm === 'delete' ? '删除' : '确认更新'}
          onClose={() => setConfirm(undefined)}
          onConfirm={() => void write(confirm === 'delete')}
        />
      )}
    </>
  )
}
const fields = [
  ['name', '名称'],
  ['tags', '标签'],
  ['owner', '负责人'],
  ['priority', '优先级'],
  ['datasetID', '共享数据集引用'],
  ['url', '网址'],
  ['mode', '执行模式'],
  ['steps', '操作步骤'],
  ['expected', '预期结果'],
  ['script', 'Playwright 脚本'],
  ['egoScript', 'ego lite 脚本'],
  ['yaml', 'YAML'],
  ['data', '测试数据'],
  ['api', '接口配置'],
] as const
function versionText(c: TestCase, key: (typeof fields)[number][0]) {
  return key === 'api' ? JSON.stringify(c.api, null, 2) : c[key]
}
function Versions({ draft, edit, close, copyVersion, workspace }: ToolProps) {
  const [items, setItems] = useState<CaseRevision[]>()
  const [selected, setSelected] = useState('0')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    let stale = false
    void versionList(draft.id)
      .then((rows) => {
        if (!stale) setItems(draft.mode === 'api' ? rows : rows.filter((row) => row.case.mode !== 'api'))
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [draft.id, draft.mode])
  const original = items?.[Number(selected)]?.case
  const prior = original ? { ...original } : undefined
  if (prior?.datasetID && !workspace.datasets?.some((d) => d.id === prior.datasetID && d.data === prior.data))
    delete prior.datasetID
  // Before the editors were separated, one ID could have both kinds of revision.
  const otherSection = prior && caseSection(prior) !== caseSection(draft)
  const destination = prior?.mode === 'api' ? '接口测试' : '端到端测试'
  const changed = fields.filter(([k]) => prior && versionText(prior, k) !== versionText(draft, k))
  return (
    <>
      <DialogHeader>
        <DialogTitle>用例版本 · {draft.name}</DialogTitle>
        <DialogDescription>
          {otherSection
            ? copyVersion
              ? '此版本属于「' + destination + '」。可在该菜单中创建未保存的副本，保留当前用例和编辑内容。'
              : '「' + destination + '」中还有未保存的编辑，请先处理后再创建副本。'
            : '选择被替换的历史版本，与当前编辑区对照。恢复时保留当前项目和网站账号，保存用例后才生效。'}
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <Message>{error}</Message>
      ) : !items ? (
        <Spinner />
      ) : !prior ? (
        <p className="console-hint">暂无历史版本。下次保存修改时将保留当前内容。</p>
      ) : (
        <>
          <Picker
            label="历史版本"
            options={items.map((v, i) => ({
              value: String(i),
              label: dateText(v.at) + ' · ' + (v.version.slice(0, 8) || '本地版本 ' + (items.length - i)) + ' · ' + v.case.name,
            }))}
            value={selected}
            onChange={setSelected}
          />
          <div className="versions-list">
            {!changed.length && <p className="console-hint">编辑内容与此版本相同</p>}
            {changed.map(([k, title]) => (
              <section key={k}>
                <strong>{title}</strong>
                <div className="version-compare">
                  <div>
                    <small>历史版本</small>
                    <pre>{versionText(prior, k) || '空'}</pre>
                  </div>
                  <div>
                    <small>当前编辑区</small>
                    <pre>{versionText(draft, k) || '空'}</pre>
                  </div>
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
        {otherSection ? (
          <Button disabled={!copyVersion} onClick={() => copyVersion?.({ ...prior, projectID: draft.projectID || '' })}>
            在「{destination}」新建副本
          </Button>
        ) : (
          <Button disabled={!prior || !changed.length} onClick={() => setConfirm(true)}>
            恢复到编辑区
          </Button>
        )}
      </DialogFooter>
      {confirm && prior && (
        <Confirm
          title="用历史版本替换编辑内容？"
          description="当前未保存的编辑会被替换。网站账号不会随版本恢复。共享数据已变更时，恢复为当时的独立数据。"
          action="恢复内容"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            const next = { ...prior, projectID: draft.projectID || '', hasLogin: !!draft.hasLogin }
            edit(next)
            close()
          }}
        />
      )}
    </>
  )
}
function SharedSteps({ draft, edit, shared, refresh, ego, close, workspace }: ToolProps) {
  const kind = draft.mode === 'script' ? (ego ? 'ego' : 'script') : 'ai'
  const [editor, setEditor] = useState<SharedStep>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [remove, setRemove] = useState<SharedStep>()
  const items = shared.filter((s) => s.kind === kind)
  const [original, setOriginal] = useState<SharedStep>()
  const impact = references(workspace, original)
  const [confirm, setConfirm] = useState(false)
  async function save(row: SharedStep, remove = false) {
    setPending(true)
    try {
      if (remove) await deleteShared(row.id)
      else await saveShared(row, impact.review)
      await refresh()
      setEditor(undefined)
      setError('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  const key = kind === 'ego' ? 'egoScript' : kind === 'script' ? 'script' : draft.mode === 'yaml' ? 'yaml' : 'steps'
  async function insert(row: SharedStep) {
    const marker = '{{step:' + row.id + '}}'
    let text = draft[key].trimEnd()
    if (key === 'yaml') {
      try {
        text = (await import('@/lib/yamlEngine')).appendYamlStep(draft.yaml, marker)
      } catch (e) {
        setError(errorText(e))
        return
      }
    } else text += (text ? '\n' : '') + (kind === 'ai' ? '' : '// ') + marker
    edit({ ...draft, [key]: text })
    close()
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>公共步骤 · {kind === 'ai' ? 'AI 操作' : kind === 'script' ? 'Playwright' : 'ego lite'}</DialogTitle>
        <DialogDescription>
          从当前模式的步骤库插入引用。修改公共步骤后，所有引用它的用例将在下次运行时使用新内容。
        </DialogDescription>
      </DialogHeader>
      {editor ? (
        <>
          <label className="preset-field">
            步骤名称
            <Input value={editor.name} onChange={(e) => setEditor({ ...editor, name: e.target.value })} />
          </label>
          <label className="preset-field">
            {kind === 'ai' ? '操作内容，每行一步' : '脚本内容'}
            <Textarea
              className="asset-source"
              value={editor.body}
              onChange={(e) => setEditor({ ...editor, body: e.target.value })}
            />
          </label>
          <p className="console-hint">
            {kind === 'ai' ? '使用 {{data.keyword}} 读取当前行。' : '使用 data.keyword 读取当前行。'}
            请勿包含密码、密钥或其他公共步骤的引用。
          </p>
          {editor.id && <Impact items={impact} />}
        </>
      ) : (
        <div className="versions-list">
          {!items.length && <p className="console-hint">暂无可引用的步骤。切换执行模式可以管理对应的步骤库。</p>}
          {items.map((s) => (
            <section key={s.id}>
              <div className="console-heading">
                <strong>{s.name}</strong>
                <div className="console-actions">
                  <IconButton
                    icon={Pencil}
                    label={'编辑 ' + s.name}
                    onClick={() => {
                      setOriginal(s)
                      setEditor(s)
                    }}
                  />
                  <IconButton label={'删除 ' + s.name} icon={Trash2} onClick={() => setRemove(s)} />
                  <Button size="sm" variant="outline" onClick={() => void insert(s)}>
                    <Plus />
                    插入引用
                  </Button>
                </div>
              </div>
              <pre>{s.body}</pre>
            </section>
          ))}
        </div>
      )}
      {error && <Message onClose={() => setError('')}>{error}</Message>}
      <DialogFooter>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => {
            if (editor) setEditor(undefined)
            else close()
          }}
        >
          {editor ? '取消' : '关闭'}
        </Button>
        {editor ? (
          <Button
            disabled={pending || !editor.name.trim() || !editor.body.trim()}
            onClick={() => (impact.cases.length ? setConfirm(true) : void save(editor))}
          >
            <Check />
            保存公共步骤
          </Button>
        ) : (
          <Button
            onClick={() => {
              setOriginal(undefined)
              setEditor({ id: '', name: '', body: '', kind })
            }}
          >
            <Plus />
            新建公共步骤
          </Button>
        )}
      </DialogFooter>
      {confirm && editor && (
        <Confirm
          title="更新公共步骤？"
          description={
            '下次执行将影响 ' +
            impact.cases.length +
            ' 条用例、' +
            impact.suites.length +
            ' 个套件和 ' +
            impact.review.timedIDs.length +
            ' 个定时任务。'
          }
          action="确认更新"
          onClose={() => setConfirm(false)}
          onConfirm={() => void save(editor)}
        />
      )}
      {remove && (
        <Confirm
          title={'删除「' + remove.name + '」？'}
          description="仅可删除没有被已保存用例引用的步骤。"
          onClose={() => setRemove(undefined)}
          onConfirm={() => void save(remove, true)}
        />
      )}
    </>
  )
}
function CaseMetadata({ draft, edit, close }: ToolProps) {
  const [tags, setTags] = useState(draft.tags ?? '')
  const [owner, setOwner] = useState(draft.owner ?? '')
  const [priority, setPriority] = useState(draft.priority || 'none')
  return (
    <>
      <DialogHeader>
        <DialogTitle>用例属性</DialogTitle>
        <DialogDescription>可按标签、负责人或优先级查找用例，保存用例后生效。历史报告保留执行时的属性。</DialogDescription>
      </DialogHeader>
      <label className="preset-field">
        标签
        <Input placeholder="冒烟，订单，支付" value={tags} onChange={(e) => setTags(e.target.value)} />
      </label>
      <label className="preset-field">
        负责人
        <Input value={owner} onChange={(e) => setOwner(e.target.value)} />
      </label>
      <label className="preset-field">
        优先级
        <Picker
          label="优先级"
          value={priority}
          onChange={setPriority}
          options={[{ value: 'none', label: '未设置' }, ...['P0', 'P1', 'P2', 'P3'].map((value) => ({ value, label: value }))]}
        />
      </label>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button
          onClick={() => {
            edit({
              ...draft,
              tags: [...new Set(tags.split(/[，、,\s]+/).filter(Boolean))].join(','),
              owner: owner.trim(),
              priority: priority === 'none' ? '' : priority,
            })
            close()
          }}
        >
          应用属性
        </Button>
      </DialogFooter>
    </>
  )
}
export default function CaseToolDialogs({ view, ...toolProps }: ToolProps & { view: string }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) toolProps.close()
      }}
    >
      <DialogContent className="preset-dialog asset-dialog">
        {view === 'metadata' ? (
          <CaseMetadata {...toolProps} />
        ) : view === 'flow' ? (
          <Suspense fallback={<Spinner />}>
            <FlowEditor {...toolProps} />
          </Suspense>
        ) : view === 'record' ? (
          <Recorder {...toolProps} />
        ) : view === 'shared' ? (
          <SharedSteps {...toolProps} />
        ) : view === 'data' ? (
          <DataEditor {...toolProps} />
        ) : (
          <Versions {...toolProps} />
        )}
      </DialogContent>
    </Dialog>
  )
}
