import { desktop, errorText } from '@/desktop'
import { formatJSON, jsonError } from '@/lib/api'
import { credentialStore } from '@/lib/platform'
import { Workbench, type APIAssertion, type APIFormField, type APIParam, type APIRequest, type APISecretRef } from '@/mygo'
import { Braces, KeyRound, Plus, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Confirm, IconButton, Message, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'

const ScriptEditor = lazy(() => import('./ScriptEditor'))
interface Fields {
  request: APIRequest
  update: (patch: Partial<APIRequest>) => void
}
export function APIParameters({
  request: { params },
  update,
  headers,
  fixedTarget,
}: Fields & { headers: boolean; fixedTarget?: boolean }) {
  const kind = headers ? 'header' : 'query'
  const name = headers ? '请求头' : '查询参数'
  function change(index: number, patch: Partial<APIParam>) {
    update({ params: params.map((row, i) => (i === index ? { ...row, ...patch } : row)) })
  }
  function rows(location: string, title: string) {
    return params.map((p, i) =>
      p.in !== location ? null : (
        <div key={i} className="api-entry">
          <Checkbox
            aria-label={'启用' + title + ' ' + (p.name || i + 1)}
            checked={!p.disabled}
            disabled={!!p.required && !p.disabled}
            onCheckedChange={(v) => change(i, { disabled: !v })}
          />
          <Input
            aria-label={title + '名称 ' + (i + 1)}
            readOnly={location === 'path' || (!!fixedTarget && !!p.required)}
            value={p.name}
            spellCheck={false}
            placeholder="名称"
            onChange={(e) => change(i, { name: e.target.value })}
          />
          <Input
            aria-label={title + '值 ' + (p.name || i + 1)}
            value={p.value}
            placeholder={p.required ? '必填' : '值'}
            aria-invalid={!!p.required && !p.value.trim()}
            spellCheck={false}
            onChange={(e) => change(i, { value: e.target.value, disabled: false })}
          />
          {p.required ? (
            <small className="api-required">必填</small>
          ) : (
            <IconButton
              icon={X}
              label={'移除' + title + ' ' + (p.name || i + 1)}
              onClick={() => update({ params: params.filter((_, j) => j !== i) })}
            />
          )}
        </div>
      ),
    )
  }
  return (
    <div className="api-fields">
      {!headers && (
        <>
          <div className="api-caption">
            <strong>路径参数</strong>
            <span>在地址中使用 {'{id}'} 占位，参数值会自动编码</span>
          </div>
          {rows('path', '路径参数')}
        </>
      )}
      <div className="api-caption">
        <strong>{name}</strong>
        <Button size="xs" variant="outline" onClick={() => update({ params: [...params, { in: kind, name: '', value: '' }] })}>
          <Plus />
          添加{name}
        </Button>
      </div>
      {rows(kind, name)}
      {headers && <p>有 JSON 请求体时自动设置 Content-Type。请在「认证」中配置密钥。</p>}
    </div>
  )
}
const checkKinds = [
  { value: 'status', label: 'HTTP 状态码' },
  { value: 'exists', label: 'JSON 字段存在' },
  { value: 'equals', label: 'JSON 字段值相等' },
  { value: 'time', label: '耗时小于 (ms)' },
  { value: 'type', label: '字段类型' },
  { value: 'range', label: '数值范围' },
  { value: 'length', label: '字段长度' },
  { value: 'contains', label: '包含' },
  { value: 'matches', label: '正则匹配' },
  { value: 'header', label: '响应头相等' },
]
export function APIAssertions({ request: { assertions, contract, checkContract }, update }: Fields) {
  function change(index: number, patch: Partial<APIAssertion>) {
    update({ assertions: assertions.map((row, i) => (i === index ? { ...row, ...patch } : row)) })
  }
  return (
    <div className="api-fields">
      <div className="api-caption">
        <strong>全部启用的断言都需通过</strong>
        <Button
          variant="outline"
          size="xs"
          onClick={() => update({ assertions: [...assertions, { kind: 'equals', path: '', value: '' }] })}
        >
          <Plus />
          添加断言
        </Button>
      </div>
      {!!contract && (
        <label className="api-caption">
          <Checkbox checked={!!checkContract} onCheckedChange={(enabled) => update({ checkContract: !!enabled })} />
          按状态码和媒体类型校验 OpenAPI 响应结构
        </label>
      )}
      {assertions.map((c, i) => (
        <div key={i} className="api-entry api-check">
          <Checkbox
            aria-label={'启用断言 ' + (i + 1)}
            checked={!c.disabled}
            onCheckedChange={(v) => change(i, { disabled: !v })}
          />
          <Picker
            label={'断言类型 ' + (i + 1)}
            options={checkKinds}
            value={c.kind}
            onChange={(kind) =>
              change(i, {
                kind,
                path: !['time', 'status', 'header'].includes(kind) && c.kind !== 'header' ? c.path : '',
                value:
                  kind === 'status'
                    ? '2xx'
                    : kind === 'time'
                      ? '1000'
                      : kind === 'type'
                        ? 'string'
                        : kind === 'range'
                          ? '[0,100]'
                          : '',
              })
            }
          />
          <div className="api-values">
            {!['time', 'status'].includes(c.kind) && (
              <Input
                aria-label={'字段路径 ' + (i + 1)}
                value={c.path}
                spellCheck={false}
                placeholder={c.kind === 'header' ? 'Content-Type' : 'data.list[0].id'}
                onChange={(e) => change(i, { path: e.target.value })}
              />
            )}
            {c.kind === 'type' ? (
              <Picker
                label={'预期类型 ' + (i + 1)}
                options={['string', 'number', 'boolean', 'array', 'object', 'null'].map((value) => ({ value, label: value }))}
                value={c.value}
                onChange={(value) => change(i, { value })}
              />
            ) : (
              c.kind !== 'exists' && (
                <Input
                  aria-label={'预期值 ' + (i + 1)}
                  value={c.value}
                  placeholder={
                    c.kind === 'status'
                      ? '200,201 或 2xx'
                      : c.kind === 'time'
                        ? '1000'
                        : c.kind === 'matches'
                          ? '^A[0-9]+$'
                          : c.kind === 'range'
                            ? '[0,100]'
                            : c.kind === 'header'
                              ? 'application/json'
                              : '例如 0'
                  }
                  onChange={(e) => change(i, { value: e.target.value })}
                />
              )
            )}
          </div>
          <IconButton
            label={'移除断言 ' + (i + 1)}
            icon={X}
            onClick={() => update({ assertions: assertions.filter((_, j) => i !== j) })}
          />
        </div>
      ))}
      <p>
        字段路径支持 data.list[0].id 和根节点 $。值按 JSON 类型比较，数字 0 和字符串 “0”
        不同。范围包含两端，长度适用于数组、文本和对象，正则采用 Go 语法。移除状态码断言或停用全部断言时，默认检查 2xx。
      </p>
    </div>
  )
}
export function APIBody({ request, update, origin }: Fields & { origin: string }) {
  const [error, setError] = useState('')
  const [switchKind, ask] = useState('')
  const [choosing, setChoosing] = useState(false)
  const kind = request.bodyKind || 'json',
    fields = request.form ?? []
  function change(i: number, patch: Partial<APIFormField>) {
    update({ form: fields.map((f, n) => (i === n ? { ...f, ...patch } : f)) })
  }
  async function choose(i: number) {
    setChoosing(true)
    setError('')
    try {
      const upload = await Workbench.chooseUpload(origin)
      if (upload.id) change(i, { upload, disabled: false })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setChoosing(false)
    }
  }
  const replace = (bodyKind: string) => update({ bodyKind, body: '', form: [] })
  return (
    <div className="api-fields">
      <div className="api-caption">
        <strong>请求体格式</strong>
        <Picker
          label="请求体格式"
          value={kind}
          disabled={choosing || !!request.requiredFields?.length}
          options={[
            { value: 'json', label: 'JSON' },
            { value: 'form', label: 'URL 编码表单' },
            { value: 'multipart', label: 'Multipart 表单' },
          ]}
          onChange={(v) => {
            if (kind !== v) {
              if (fields.length || request.body.trim()) ask(v)
              else replace(v)
            }
          }}
        />
      </div>
      {kind === 'json' ? (
        <JSONBody request={request} update={update} />
      ) : (
        <>
          <div className="api-caption">
            <strong>表单字段 · {fields.length}</strong>
            <div className="console-actions">
              <Button size="xs" variant="outline" onClick={() => update({ form: [...fields, { name: '', value: '' }] })}>
                <Plus />
                添加字段
              </Button>
              {kind === 'multipart' && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => update({ form: [...fields, { name: 'file', value: '', file: true }] })}
                >
                  <Plus />
                  添加文件
                </Button>
              )}
            </div>
          </div>
          {fields.map((f, i) => (
            <div className="api-entry" key={i}>
              <Checkbox
                aria-label={'启用表单字段 ' + (i + 1)}
                checked={!f.disabled}
                disabled={!!f.required && !f.disabled}
                onCheckedChange={(v) => change(i, { disabled: !v })}
              />
              <Input
                aria-label={'表单字段名 ' + (i + 1)}
                placeholder="字段名"
                value={f.name}
                readOnly={!!f.required}
                onChange={(e) => change(i, { name: e.target.value })}
              />
              {f.file ? (
                <Button variant="outline" size="sm" disabled={choosing || !desktop || !origin} onClick={() => void choose(i)}>
                  {f.upload ? f.upload.name + ' · ' + f.upload.bytes + ' B' : '选择本机文件'}
                </Button>
              ) : (
                <Input
                  aria-label={'表单字段值 ' + (i + 1)}
                  value={f.value}
                  placeholder={f.required ? '必填' : '字段值'}
                  onChange={(e) => change(i, { value: e.target.value, disabled: false })}
                />
              )}
              {f.required ? (
                <small className="api-required">必填</small>
              ) : (
                <IconButton
                  icon={X}
                  label={'移除表单字段 ' + (i + 1)}
                  onClick={() => update({ form: fields.filter((_, n) => n !== i) })}
                />
              )}
            </div>
          ))}
          <p>
            同名字段可重复添加。文本合计最多 2 MB。
            {kind === 'multipart' ? '文件合计最多 10 MB。文件只在所选站点可用，变更或导入后需重新选择。' : ''}
          </p>
        </>
      )}
      {error && <Message onClose={() => setError('')}>{error}</Message>}
      {switchKind && (
        <Confirm
          title="更改请求体格式？"
          description="当前请求体和表单字段将清空，保存用例后生效。"
          action="确认更改"
          onClose={() => ask('')}
          onConfirm={() => replace(switchKind)}
        />
      )}
    </div>
  )
}
function JSONBody({ request, update }: Fields) {
  const issue = jsonError(request.body)
  return (
    <div className="api-fields">
      <div className="api-caption">
        <strong>JSON 请求体{request.bodyRequired ? ' · 必填' : ''}</strong>
        <Button
          variant="outline"
          size="xs"
          disabled={!request.body.trim() || !!issue}
          onClick={() => update({ body: formatJSON(request.body) })}
        >
          <Braces />
          格式化 JSON
        </Button>
      </div>
      <Suspense fallback={<Spinner />}>
        <ScriptEditor jsonLabel="JSON 请求体" value={request.body} onChange={(body) => update({ body })} />
      </Suspense>
      <p>
        {['GET', 'HEAD'].includes(request.method)
          ? 'GET 和 HEAD 使用查询参数，请留空请求体。'
          : '请求体随用例保存，勿填写密码、令牌或其他密钥。'}
      </p>
    </div>
  )
}
const authOptions = [
  { value: 'none', label: '无认证' },
  { value: 'bearer', label: 'Bearer Token' },
  { value: 'apiKey', label: 'API Key' },
]
export function APIAuth({ request, update, origin, projectID }: Fields & { origin: string; projectID: string }) {
  const { auth, authHeader } = request
  const ref = { origin, projectID, auth, authHeader }
  return (
    <div className="api-fields">
      <div className="api-caption">
        <strong>认证方式</strong>
        <Picker
          label="认证方式"
          options={auth === 'pending' ? [{ value: 'pending', label: '请选择认证方式' }, ...authOptions] : authOptions}
          value={auth || 'none'}
          onChange={(v) => update({ auth: v, authHeader: v === 'apiKey' ? 'X-API-Key' : '' })}
        />
        {auth === 'apiKey' && (
          <Input
            aria-label="API Key 请求头名称"
            placeholder="请求头名称"
            value={authHeader}
            spellCheck={false}
            onChange={(e) => update({ authHeader: e.target.value })}
          />
        )}
      </div>
      {auth === 'pending' && (
        <p className="api-warning">文档要求的认证方式暂不支持，或需同时使用多种认证。请先核对服务要求再选择。</p>
      )}
      {(auth === 'bearer' || auth === 'apiKey') &&
        (origin ? <SecretField key={JSON.stringify(ref)} scope={ref} /> : <p>请填写完整请求地址并确认当前环境的站点映射。</p>)}
      <p>同一工作区、项目组和目标站点下的相同认证配置共用本机{credentialStore}中的密钥。切换站点或移动用例后会重新匹配。</p>
    </div>
  )
}
// Remount on any change in scope. Unsubmitted credentials never enter a case,
// a launch request, the browser preview store or a different site's input.
function SecretField({ scope }: { scope: APISecretRef }) {
  const [value, setValue] = useState('')
  const [saved, setSaved] = useState<boolean>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<'save' | 'delete'>()
  const { auth, origin, authHeader, projectID } = scope
  useEffect(() => {
    if (!desktop || (auth === 'apiKey' && !authHeader.trim())) return
    let stale = false
    const timer = window.setTimeout(() => {
      void Workbench.manageAPISecret({ auth, origin, authHeader, projectID }, 'status', '')
        .then((found) => {
          if (!stale) setSaved(found)
        })
        .catch((e) => {
          if (!stale) setError(errorText(e))
        })
    }, 220)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [auth, origin, authHeader, projectID])
  async function manage(action: 'save' | 'delete') {
    setPending(true)
    setError('')
    try {
      setSaved(await Workbench.manageAPISecret(scope, action, action === 'save' ? value : ''))
      setValue('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <div className="api-caption">
        <code>{origin}</code>
        <span role="status">
          {!desktop ? '请在桌面端管理密钥' : saved === undefined ? '' : saved ? `${credentialStore}中已保存` : '尚未配置密钥'}
        </span>
      </div>
      <div className="api-secret">
        <Input
          type="password"
          aria-label="接口密钥"
          autoComplete="new-password"
          disabled={!desktop || pending}
          value={value}
          placeholder={auth === 'bearer' ? '仅输入 Token，无需 Bearer 前缀' : '输入 API Key'}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!value.trim() || pending || saved === undefined}
          onClick={() => (saved ? setConfirm('save') : void manage('save'))}
        >
          <KeyRound />
          保存密钥
        </Button>
        {saved && (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirm('delete')}>
            删除密钥
          </Button>
        )}
      </div>
      {value && <p className="api-required">请先保存密钥。切换面板会清除未保存的输入，发送请求仅使用已保存的密钥。</p>}
      {error && <Message>{error}</Message>}
      {confirm && (
        <Confirm
          title={confirm === 'save' ? '替换现有接口密钥？' : '删除此接口密钥？'}
          description={'当前项目组中使用 ' + origin + ' 且认证配置相同的用例都会受影响。'}
          action={confirm === 'save' ? '替换密钥' : '删除密钥'}
          onClose={() => setConfirm(undefined)}
          onConfirm={() => void manage(confirm)}
        />
      )}
    </>
  )
}

export function APIExtractions({ request, update }: Fields) {
  const entries = request.extracts ?? []
  return (
    <section className="api-fields">
      <div className="api-caption">
        <strong>从本次成功响应提取业务字段</strong>
        <Button
          variant="outline"
          size="xs"
          disabled={entries.length >= 32}
          onClick={() => update({ extracts: [...entries, { name: '', path: '' }] })}
        >
          <Plus data-icon="inline-start" />
          添加变量
        </Button>
      </div>
      {entries.map((item, i) => (
        <div className="api-values" key={i}>
          <Input
            aria-label={'变量名称 ' + (i + 1)}
            placeholder="orderId"
            value={item.name}
            onChange={(event) => update({ extracts: entries.map((x, j) => (i === j ? { ...x, name: event.target.value } : x)) })}
          />
          <Input
            aria-label={'提取字段 ' + (i + 1)}
            placeholder="data.orderId"
            value={item.path}
            onChange={(event) => update({ extracts: entries.map((x, j) => (i === j ? { ...x, path: event.target.value } : x)) })}
          />
          <IconButton
            label={'移除变量 ' + (i + 1)}
            icon={X}
            onClick={() => update({ extracts: entries.filter((_, j) => i !== j) })}
          />
        </div>
      ))}
      <p>
        在后续调用的路径参数、查询参数、表单文本或 JSON 值中填写 <code>{'{{flow.orderId}}'}</code>
        。仅支持文本、数字和布尔值。请勿提取凭据，变量不会写入历史。单独调试时请使用固定参数。
      </p>
    </section>
  )
}
