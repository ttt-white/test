import { errorText } from '@/desktop'
import { observedMethods, responseCheckCode, type ResponseCheck } from '@/lib/responseCheck'
import type { TestCase } from '@/mygo'
import { useState } from 'react'
import { Message, Picker } from './shared'
import { Button } from './ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'

const methods = observedMethods.map((value) => ({ value, label: value }))
interface Props {
  draft: TestCase
  edit: (row: TestCase) => void
  close: () => void
}
export function ResponseCheckEditor({ draft, edit, close }: Props) {
  const [form, setForm] = useState<ResponseCheck>({ trigger: '', method: 'GET', status: '200', path: '', field: '', target: '' })
  function update(key: keyof ResponseCheck, value: string) {
    setForm({ ...form, [key]: value })
  }
  function input(key: keyof ResponseCheck, label: string, hint: string) {
    return (
      <label className="preset-field">
        {label}
        <Input value={form[key]} placeholder={hint} spellCheck={false} onChange={(e) => update(key, e.target.value)} />
      </label>
    )
  }
  let script = '',
    error = ''
  if (Object.values(form).every((x) => x.trim())) {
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
      {input('trigger', '点击元素的选择器', '#search')}
      <div className="check-response-fields">
        <label className="preset-field">
          请求方法
          <Picker label="请求方法" value={form.method} options={methods} onChange={(v) => update('method', v)} />
        </label>
        {input('path', '请求路径', '/api/orders')}
        {input('status', '预期状态码', '200')}
      </div>
      <div className="check-response-values">
        {input('field', 'JSON 字段', 'data.list[0].name')}
        {input('target', '结果元素的选择器', '#order-name')}
      </div>
      <p className="console-hint">
        按请求方法和路径匹配第一条响应，忽略查询参数。请使用文本、数字或布尔字段。不会额外发送请求或读取接口密钥，页面点击本身可能修改数据。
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
