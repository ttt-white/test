import { desktop, dateText, deleteShared, errorText, saveShared, versionList } from '@/desktop'
import { appendYamlStep } from '../../e2e/yaml'
import { csvRows, testRows, rowCount, editableRows } from '@/lib/data'
import { caseSection } from '@/lib/projects'
import { Workbench } from '@/mygo'
import type { CaseRevision, SharedStep, TestCase, Workspace } from '@/mygo'
import {
  Network,
  ListOrdered,
  CircleDot,
  Braces,
  Check,
  FileInput,
  History,
  LibraryBig,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FlowEditor } from './FlowEditor'
import { ResponseCheckEditor } from './ResponseCheck'
import { Confirm, IconButton, Message, Picker } from './shared'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'
import { Spinner } from './ui/spinner'

interface Props {
  draft: TestCase
  copyVersion: ((row: TestCase) => void) | null
  edit: (c: TestCase) => void
  ego: boolean
  shared: SharedStep[]
  refresh: () => Promise<Workspace>
  busy: boolean
  loginPending: boolean
}
type ToolProps = Props & { close: () => void }
function Recorder({ draft, edit, close, loginPending }: ToolProps) {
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
          在独立 Chromium 窗口手动操作，关闭录制窗口或点击「结束录制」后生成可编辑的 Playwright 脚本。
        </DialogDescription>
      </DialogHeader>
      <p className="console-hint">
        仅记录入口站点主页面的点击、选项、勾选、回车和输入框定位。输入值留空，录制后请补充非敏感数据和断言。操作会真实影响目标站点。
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
function DataEditor({ draft, edit, close }: ToolProps) {
  const [source, setSource] = useState(() => editableRows(draft.data))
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
          <Button size="sm" variant="outline" onClick={() => file.current?.click()}>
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
            disabled={!source}
          >
            清空
          </Button>
        </div>
      </div>
      <Textarea
        className="asset-source"
        spellCheck={false}
        aria-label="JSON 测试数据"
        value={source}
        onChange={(e) => {
          setSource(e.target.value)
          setError('')
        }}
        placeholder={'[\n  {"keyword": "苹果"},\n  {"keyword": "柠檬"}\n]'}
      />
      {rows[0] && <p className="console-hint">数据列 · {Object.keys(rows[0]).join('、')}</p>}
      <p className="console-hint">
        AI 和 YAML 操作可使用 <code>{'{{data.keyword}}'}</code>，Playwright 和 ego lite 脚本通过 <code>data.keyword</code>{' '}
        读取当前行。CSV 值均为文本。
      </p>
      {(warning || error) && <Message>{error || warning}</Message>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button
          disabled={!!warning || !!error}
          onClick={() => {
            const next = { ...draft }
            if (rows.length) next.data = JSON.stringify(rows)
            else delete next.data
            edit(next)
            close()
          }}
        >
          应用到编辑区
        </Button>
      </DialogFooter>
    </>
  )
}
const fields = [
  ['name', '名称'],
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
function Versions({ draft, edit, close, copyVersion }: ToolProps) {
  const [items, setItems] = useState<CaseRevision[]>()
  const [selected, setSelected] = useState('0')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    let stale = false
    void versionList(draft.id)
      .then((rows) => {
        if (!stale) setItems(rows)
      })
      .catch((e) => {
        if (!stale) setError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [draft.id])
  const prior = items?.[Number(selected)]?.case
  // Before the editors were separated, one ID could have both kinds of revision.
  const otherSection = prior && caseSection(prior) !== caseSection(draft)
  const destination = prior?.mode === 'api' ? '接口测试' : '测试用例'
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
          description="当前未保存的编辑会被替换。网站账号不会随版本恢复。"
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
function SharedSteps({ draft, edit, shared, refresh, ego, close }: ToolProps) {
  const kind = draft.mode === 'script' ? (ego ? 'ego' : 'script') : 'ai'
  const [editor, setEditor] = useState<SharedStep>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [remove, setRemove] = useState<SharedStep>()
  const items = shared.filter((s) => s.kind === kind)
  async function save(row: SharedStep, remove = false) {
    setPending(true)
    try {
      if (remove) await deleteShared(row.id)
      else await saveShared(row)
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
  function insert(row: SharedStep) {
    const marker = '{{step:' + row.id + '}}'
    let text = draft[key].trimEnd()
    if (key === 'yaml') {
      try {
        text = appendYamlStep(draft.yaml, marker)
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
          <p className="console-hint">请勿包含密码、密钥或其他公共步骤的引用。</p>
        </>
      ) : (
        <div className="versions-list">
          {!items.length && <p className="console-hint">暂无可引用的步骤。切换执行模式可以管理对应的步骤库。</p>}
          {items.map((s) => (
            <section key={s.id}>
              <div className="console-heading">
                <strong>{s.name}</strong>
                <div className="console-actions">
                  <IconButton icon={Pencil} label={'编辑 ' + s.name} onClick={() => setEditor(s)} />
                  <IconButton label={'删除 ' + s.name} icon={Trash2} onClick={() => setRemove(s)} />
                  <Button size="sm" variant="outline" onClick={() => insert(s)}>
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
          <Button disabled={pending || !editor.name.trim() || !editor.body.trim()} onClick={() => void save(editor)}>
            <Check />
            保存公共步骤
          </Button>
        ) : (
          <Button onClick={() => setEditor({ id: '', name: '', body: '', kind })}>
            <Plus />
            新建公共步骤
          </Button>
        )}
      </DialogFooter>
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
export function CaseTools(props: Props) {
  const [view, setView] = useState('')
  const { draft, busy } = props
  const toolProps = { ...props, close: () => setView('') }
  return (
    <div className="case-tools">
      {(draft.mode === 'ai' || draft.mode === 'yaml') && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('flow')}>
          <ListOrdered />
          可视化步骤
        </Button>
      )}
      {draft.mode === 'script' && !props.ego && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('response')}>
          <Network />
          联合验证
        </Button>
      )}
      {draft.mode !== 'api' && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('shared')}>
          <LibraryBig />
          公共步骤
        </Button>
      )}
      {draft.mode !== 'api' && (
        <Button size="xs" variant={draft.data ? 'secondary' : 'ghost'} disabled={busy} onClick={() => setView('data')}>
          <Braces />
          测试数据{draft.data ? (rowCount(draft.data) ? ' · ' + rowCount(draft.data) + ' 行' : ' · 请修正') : ''}
        </Button>
      )}
      <Button size="xs" variant="ghost" disabled={!draft.id || busy} onClick={() => setView('versions')}>
        <History />
        版本记录
      </Button>
      {desktop && !props.ego && draft.mode !== 'api' && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => setView('record')}>
          <CircleDot />
          录制操作
        </Button>
      )}
      {!!view && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setView('')
          }}
        >
          <DialogContent className="preset-dialog asset-dialog">
            {view === 'response' ? (
              <ResponseCheckEditor {...toolProps} />
            ) : view === 'flow' ? (
              <FlowEditor {...toolProps} />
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
      )}
    </div>
  )
}
