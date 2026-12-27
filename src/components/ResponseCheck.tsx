import { errorText } from '@/desktop'
import { observedMethods, responseCheckCode, type ResponseCheck } from '@/lib/responseCheck'
import { Workbench, type APIFlowRef, type ObservedCall, type TestCase } from '@/mygo'
import { useEffect, useState } from 'react'
import { Message, Picker } from './shared'
import { Button } from './ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'

const methods = observedMethods.map((value) => ({ value, label: value }))
interface Props {
  source?: APIFlowRef | undefined
  draft: TestCase
  edit: (row: TestCase) => void
  close: () => void
}
export function ResponseCheckEditor({ source, draft, edit, close }: Props) {
  const [form, setForm] = useState<ResponseCheck>({
    trigger: '',
    method: 'GET',
    status: '200',
    path: '',
    field: '',
    target: '',
  })
  const [calls, setCalls] = useState<ObservedCall[]>([])
  const [picked, setPicked] = useState('manual')
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    if (!source) return
    let stopped = false
    void Workbench.apiFlow(source)
      .then((flow) => {
        if (!stopped) setCalls(flow.steps.map((step) => step.call))
      })
      .catch((e) => {
        if (!stopped) setLoadError(errorText(e))
      })
    return () => {
      stopped = true
    }
  }, [source])
  const choices = calls.flatMap((call, i) =>
    !call.origin && !call.path.includes('{') && observedMethods.includes(call.method)
      ? [{ value: String(i), label: i + 1 + ' · ' + call.method + ' ' + call.path }]
      : [],
  )
  function choose(value: string) {
    setPicked(value)
    const call = calls[Number(value)]
    if (call)
      setForm({
        ...form,
        path: call.path,
        query: '',
        method: call.method,
        status: call.status >= 200 && call.status < 300 ? String(call.status) : '200',
      })
  }
  function update(key: keyof ResponseCheck, value: string) {
    if (key === 'path' || key === 'method' || key === 'status') setPicked('manual')
    setForm({ ...form, [key]: value })
  }
  function input(key: keyof ResponseCheck, label: string, hint: string) {
    return (
      <label className="preset-field">
        {label}
        <Input value={form[key] ?? ''} placeholder={hint} spellCheck={false} onChange={(e) => update(key, e.target.value)} />
      </label>
    )
  }
  let script = '',
    error = ''
  if ([form.trigger, form.method, form.path, form.field, form.target, form.status].every((x) => x.trim())) {
    try {
      script = responseCheckCode(form)
    } catch (e) {
      error = errorText(e)
    }
  }
  function append() {
    if (!script) return
    edit({ ...draft, script: [draft.script.trimEnd(), script].filter(Boolean).join('\n\n') })
    close()
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>网页与接口联合验证</DialogTitle>
        <DialogDescription>
          点击一个控件，检查它触发的同站点响应，再核对 JSON 字段与页面文字。仅生成脚本，执行时才点击。
        </DialogDescription>
      </DialogHeader>
      {choices.length > 0 && (
        <label className="preset-field">
          从动线填入
          <Picker
            label="选择同站点调用"
            options={[{ value: 'manual', label: '选择已记录的同站点调用' }, ...choices]}
            value={picked}
            onChange={choose}
          />
        </label>
      )}
      {loadError && <Message>{loadError}</Message>}
      {input('trigger', '点击元素的选择器', '#search')}
      <div className="check-response-fields">
        <label className="preset-field">
          请求方法
          <Picker label="请求方法" value={form.method} options={methods} onChange={(v) => update('method', v)} />
        </label>
        {input('path', '请求路径', '/api/orders')}
        {input('status', '预期状态码', '200')}
      </div>
      {input('query', '查询条件（可选）', 'page=2&size=10')}
      <div className="check-response-values">
        {input('field', 'JSON 字段', 'data.list[0].name')}
        {input('target', '结果元素的选择器', '#order-name')}
      </div>
      <p className="console-hint">
        按同站点、方法、路径和指定查询条件匹配。遇到多个匹配请求请细化条件，勿填入密钥。请使用文本、数字或布尔字段。不会额外发送请求或读取接口密钥，页面点击本身可能修改数据。
      </p>
      {script && (
        <label className="preset-field">
          脚本预览
          <Textarea className="asset-source" readOnly value={script} spellCheck={false} />
        </label>
      )}
      {error && <Message>{error}</Message>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button disabled={!script} onClick={append}>
          追加到脚本
        </Button>
      </DialogFooter>
    </>
  )
}
