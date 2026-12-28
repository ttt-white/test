import { desktop, errorText } from '@/desktop'
import {
  actionsFor,
  nativeInstruction,
  nativeVerbs,
  parseNativePlan,
  runNativePlan,
  type NativeAction,
  type NativeStep,
} from '@/lib/computer'
import { Workbench, type ComputerApp, type ComputerView } from '@/mygo'
import '@/styles/trial.css'
import '@/styles/computer.css'
import { AppWindow, ListChecks, Monitor, Play, Plus, RefreshCw, Square } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Confirm, Message, Picker, Status } from './shared'
import { Button } from './ui/button'
import { Field, FieldGroup, FieldLabel } from './ui/field'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'

const supported = desktop && /Macintosh|Mac OS X/.test(navigator.userAgent)
const sample = '在「搜索框」填写「周报」\n点击「搜索」\n向下滚动\n检查「搜索结果」'

export default function Computer() {
  const [apps, setApps] = useState<ComputerApp[]>()
  const [selected, setSelected] = useState('')
  const [view, setView] = useState<ComputerView>()
  const [filter, setFilter] = useState('')
  const [source, setSource] = useState('')
  const [plan, setPlan] = useState<NativeStep[]>()
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [results, setResults] = useState<{ text: string; status: string }[]>([])
  const current = useRef<AbortController | null>(null)
  const lastApp = useRef('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const caret = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (caret.current === null) return
    editor.current?.focus()
    editor.current?.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [source])
  const app = apps?.find((a) => a.id === selected)
  const busy = !!pending
  const running = pending === 'running'
  useEffect(
    () => () => {
      current.current?.abort()
      if (lastApp.current) void Workbench.computerClose(lastApp.current).catch(() => {})
    },
    [],
  )

  function select(id: string) {
    if (lastApp.current && lastApp.current !== id) {
      void Workbench.computerClose(lastApp.current).catch(() => {})
      lastApp.current = ''
    }
    setSelected(id)
    setFilter('')
    setError('')
    setResults([])
    setView(undefined)
    setPlan(undefined)
  }
  async function inspect(list: boolean) {
    if (busy || !supported) return
    setError('')
    setPending(list ? 'list' : 'read')
    setView(undefined)
    try {
      if (list) {
        select('')
        setApps(undefined)
        const options = await Workbench.computerApps()
        setApps(options)
      } else {
        lastApp.current = selected
        setView(await Workbench.computerRead(selected))
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending('')
    }
  }
  function edit(next: string) {
    setSource(next)
    setResults([])
    setError('')
  }
  function append(action: NativeAction, name: string) {
    try {
      const next = [source.trimEnd(), nativeInstruction(action, name)].filter(Boolean).join('\n')
      caret.current = next.length - (action === 'fill' ? 1 : 0)
      edit(next)
    } catch (e) {
      setError(errorText(e))
    }
  }
  function preview() {
    try {
      setError('')
      setPlan(parseNativePlan(source))
    } catch (e) {
      setError(errorText(e))
    }
  }
  async function run(steps: NativeStep[]) {
    if (!app || !view || busy || current.current) return
    const task = new AbortController()
    current.current = task
    setPending('running')
    setError('')
    setResults(
      steps.map((step) => ({ text: nativeVerbs[step.action] + (step.name ? ' · ' + step.name : ''), status: 'pending' })),
    )
    const progress = (index: number, status: string) =>
      setResults((old) => old.map((row, i) => (i === index ? { ...row, status } : row)))
    let active = 0
    try {
      await runNativePlan(
        steps,
        {
          read: async () => {
            const snapshot = await Workbench.computerRead(app.id)
            setView(snapshot)
            return snapshot
          },
          act: Workbench.computerAct,
        },
        task.signal,
        (index, status) => {
          active = index
          progress(index, status)
        },
      )
      await new Promise((resolve) => setTimeout(resolve, 180))
      if (!task.signal.aborted) {
        try {
          setView(await Workbench.computerRead(app.id))
        } catch (e) {
          setView(undefined)
          setError('操作已送达，刷新窗口失败。' + errorText(e))
        }
      }
    } catch (e) {
      setView(undefined)
      if (!task.signal.aborted) {
        progress(active, 'failed')
        setError('第 ' + (active + 1) + ' 步停止。' + errorText(e))
      }
    } finally {
      setResults((old) =>
        old.map((row) =>
          row.status === 'running' || row.status === 'pending'
            ? { ...row, status: task.signal.aborted ? 'canceled' : 'skipped' }
            : row,
        ),
      )
      current.current = null
      setPending('')
    }
  }
  const controls = view?.controls.filter((c) => (c.name + ' ' + c.role).toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <main className="trial-page computer-page">
      <div className="trial-layout">
        <section className="surface trial-input">
          <div className="trial-row">
            <h2>
              <AppWindow />
              目标应用
            </h2>
            <Button variant="outline" size="sm" disabled={!supported || busy} onClick={() => void inspect(true)}>
              {pending === 'list' ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
              {apps ? '刷新应用列表' : '获取应用列表'}
            </Button>
          </div>
          {!supported && <p className="trial-warning">本机控制需要在 macOS 桌面版中运行。这里可预览操作格式。</p>}
          <FieldGroup>
            <Field>
              <FieldLabel>正在运行的应用</FieldLabel>
              <div className="trial-row computer-target">
                <Picker
                  label="正在运行的应用"
                  placeholder={apps?.length === 0 ? '未找到可用应用' : '选择应用'}
                  value={selected}
                  options={apps?.map((a) => ({ label: a.name, value: a.id })) ?? []}
                  disabled={busy || !apps?.length}
                  onChange={select}
                />
                <Button variant="outline" disabled={!app || busy} onClick={() => void inspect(false)}>
                  {pending === 'read' ? <Spinner data-icon="inline-start" /> : <Monitor data-icon="inline-start" />}
                  {view ? '刷新窗口' : '读取窗口'}
                </Button>
              </div>
              <p>只读取所选应用当前窗口的控件名称和静态文字。请勿选择含敏感信息的窗口。</p>
            </Field>
            <Field>
              <FieldLabel htmlFor="computer-steps">操作步骤</FieldLabel>
              <Textarea
                id="computer-steps"
                ref={editor}
                disabled={busy}
                spellCheck={false}
                value={source}
                onChange={(e) => edit(e.target.value)}
                placeholder={sample}
              />
              <p>每行一步。可从控件列表加入，也可以直接输入。填写会替换已有内容，请勿输入密码。</p>
            </Field>
          </FieldGroup>
          <div className="trial-row">
            <p>仅本机执行，离开此页即停止后续步骤。</p>
            {running ? (
              <Button variant="destructive" onClick={() => current.current?.abort()}>
                <Square data-icon="inline-start" />
                停止
              </Button>
            ) : (
              <Button disabled={!view || busy || !source.trim()} onClick={preview}>
                <Play data-icon="inline-start" />
                核对并运行
              </Button>
            )}
          </div>
          {error && <Message onClose={() => setError('')}>{error}</Message>}
          {results.length > 0 && (
            <div className="trial-progress" aria-live="polite">
              <strong>
                执行记录 · 已通过 {results.filter((r) => r.status === 'passed').length}/{results.length}
              </strong>
              <ol>
                {results.map((r, i) => (
                  <li key={i}>
                    <Status compact status={r.status} />
                    <span>{r.text}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
        <section className="surface trial-output">
          <div className="trial-row">
            <h2>
              <ListChecks />
              {view?.window || '窗口控件'}
            </h2>
            {view && <p>{controls?.length} 项</p>}
          </div>
          {view ? (
            <>
              <Input
                type="search"
                aria-label="筛选窗口控件"
                placeholder="按名称或控件类型筛选"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {view.truncated && <p className="trial-warning">窗口内容较多，只显示部分控件。请缩小目标范围后刷新窗口。</p>}
              {!controls?.length && <p>{filter ? '没有匹配的控件。' : '该窗口没有可用控件。请检查应用是否支持辅助功能。'}</p>}
              <ul className="computer-controls" aria-label="窗口控件">
                {controls?.map((control, i) => (
                  <li key={i}>
                    <div>
                      <span>{control.name}</span>
                      <p>{control.role}</p>
                    </div>
                    {actionsFor(control.kind).map((action) => (
                      <Button
                        key={action}
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        aria-label={'加入' + nativeVerbs[action] + ' · ' + control.name}
                        onClick={() => append(action, control.name)}
                      >
                        <Plus data-icon="inline-start" />
                        {nativeVerbs[action]}
                      </Button>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="trial-guide">
              <div>
                <b>1</b>
                <div>
                  <strong>允许辅助功能</strong>
                  <p>在 macOS「系统设置 → 隐私与安全性 → 辅助功能」允许 Test，再获取应用列表。</p>
                </div>
              </div>
              <div>
                <b>2</b>
                <div>
                  <strong>选择并读取窗口</strong>
                  <p>先在目标应用中打开要测试的窗口。读取后，可从列表加入点击、填写、滚动和检查步骤。</p>
                </div>
              </div>
              <div>
                <b>3</b>
                <div>
                  <strong>核对后运行</strong>
                  <p>
                    操作会影响真实数据。每步都会重新定位控件，窗口变化、操作目标重名或找不到时停止。检查只核对控件名称或静态文字。
                  </p>
                </div>
              </div>
              <p>本机操作不截图、不调用模型，不写入运行历史。Playwright 脚本用于网页测试。</p>
            </div>
          )}
        </section>
      </div>
      {plan && app && view && (
        <Confirm
          title="确认操作本机应用？"
          description={
            '将在「' +
            app.name +
            '」的「' +
            (view.window || '当前窗口') +
            '」依次执行 ' +
            plan.length +
            ' 步。操作会影响真实数据，填写会替换原内容。'
          }
          action="开始操作"
          onClose={() => setPlan(undefined)}
          onConfirm={() => void run(plan)}
        >
          <ol aria-label="待执行的本机操作" className="computer-preview" tabIndex={0}>
            {plan.map((step, i) => (
              <li key={i}>
                {nativeVerbs[step.action]}
                {step.name && '「' + step.name + '」'}
                {step.action === 'fill' && ' · ' + Array.from(step.value).length + ' 个字符'}
              </li>
            ))}
          </ol>
        </Confirm>
      )}
    </main>
  )
}
