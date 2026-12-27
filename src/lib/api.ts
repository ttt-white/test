import type { APIRequest, TestCase } from '../mygo'

export const apiMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
export const mixedMessage = '接口用例与网页用例请分批运行，分别保存为套件'
export function newAPI(): APIRequest {
  return {
    method: 'GET',
    auth: 'none',
    authHeader: '',
    params: [],
    body: '',
    timeoutMs: 30000,
    assertions: [{ kind: 'status', path: '', value: '2xx' }],
  }
}
export const apiWrite = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method)
export function apiPaths(url: string) {
  return [...new Set([...(url.split('?')[0] ?? '').matchAll(/\{([^{}?#/]+)\}/g)].map((m) => m[1]!))]
}
export function syncPaths(request: APIRequest, url: string) {
  const paths = apiPaths(url)
  const params = request.params.filter((p) => p.in !== 'path' || paths.includes(p.name))
  for (const name of paths) {
    if (!params.some((p) => p.in === 'path' && p.name === name)) params.push({ in: 'path', name, value: '', required: true })
  }
  return { ...request, params }
}
export function jsonError(value: string) {
  if (!value.trim()) return ''
  try {
    JSON.parse(value)
    return ''
  } catch (e) {
    return e instanceof Error ? 'JSON 格式错误 · ' + e.message : 'JSON 格式错误'
  }
}
// Pretty-print valid JSON without converting 64-bit identifiers to JS numbers.
export function formatJSON(raw: string) {
  if (!raw.trim() || jsonError(raw)) return raw
  let formatted = '',
    depth = 0,
    quoted = false,
    escape = false,
    last = ''
  const line = () => '\n' + '  '.repeat(Math.min(48, depth))
  for (const c of raw) {
    if (quoted) {
      formatted += c
      if (escape) escape = false
      else if (c === '\\') escape = true
      else if (c === '"') quoted = false
      last = c
      continue
    }
    if (/\s/.test(c)) continue
    if (c === '}' || c === ']') {
      depth--
      if (last !== '{' && last !== '[') formatted += line()
    } else if (last === '{' || last === '[' || last === ',') formatted += line()
    if (c === '{' || c === '[') depth++
    if (c === '"') quoted = true
    formatted += c === ':' ? ': ' : c
    last = c
  }
  return formatted
}
// Match the importer's JSON Pointer encoding, including every item of an
// array. An absent optional parent does not require descendants to exist.
function requiredField(value: unknown, parts: string[], index = 0): boolean {
  const part = parts[index]
  if (part === undefined) return true
  if (part === '~2') return Array.isArray(value) && value.every((item: unknown) => requiredField(item, parts, index + 1))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
  if (!Object.hasOwn(value, key)) return index < parts.length - 1
  const child = (value as Record<string, unknown>)[key]
  return child != null && requiredField(child, parts, index + 1)
}
export function apiPending(row: TestCase): string {
  const a = row.api
  if (row.mode !== 'api' || !a) return ''
  if (a.auth === 'pending') return '请在「认证」中确认文档要求的认证方式'
  const missing = apiPaths(row.url).find((name) => !a.params.some((p) => p.in === 'path' && p.name === name && p.value.trim()))
  if (missing) return '请补充路径参数 ' + missing
  const param = a.params.find((p) => p.required && (p.disabled || !p.value.trim()))
  if (param) return '请补充必填参数 ' + param.name
  if (a.bodyRequired && !a.body.trim()) return '请补充必填 JSON 请求体'
  if (a.body.trim()) {
    if (['GET', 'HEAD'].includes(a.method)) return 'GET 和 HEAD 请使用查询参数并清空请求体'
    const err = jsonError(a.body)
    if (err) return err
    if (a.requiredFields?.length) {
      const json: unknown = JSON.parse(a.body)
      for (const field of a.requiredFields) {
        if (!requiredField(json, field.slice(1).split('/'))) return '请补充请求体必填字段 ' + field.replaceAll('/~2/', '/[]/')
      }
    }
  }
  return ''
}
const headerPattern = /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/
const reservedHeaders = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'trailer',
  'upgrade',
  'proxy-authorization',
  'cookie',
  'set-cookie',
])
function validHeader(name: string) {
  return headerPattern.test(name) && !reservedHeaders.has(name.toLowerCase())
}
const fieldPattern = /^(?:\$\.)?(?:[^.[\]\s$]+|\$?\[\d+\])(?:\.[^.[\]\s$]+|\[\d+\])*$/
export function apiSaveIssue(row: TestCase) {
  const a = row.api
  if (!a) return '请填写接口配置'
  if (row.data || row.hasLogin) return '接口用例不能使用网站账号或网页测试数据，请检查用例配置'
  if (!Number.isInteger(a.timeoutMs) || a.timeoutMs < 1 || a.timeoutMs > 60000) return '请填写 1 至 60000 毫秒的超时时间'
  const url = row.url.trim()
  if (!apiMethods.includes(a.method)) return '请检查接口请求方法'
  if (!/^https?:\/\/[^/?#]+/i.test(url) || !URL.canParse(url) || /[#\s\\]|%(?![\da-f]{2})/i.test(url))
    return '请填写完整的 HTTP(S) 地址，移除空格和锚点'
  const parsed = new URL(url)
  if (parsed.username || parsed.password || parsed.port === '0' || /[{}]/.test(parsed.host)) return '请检查站点端口并移除账号密码'
  const path = url.split('?')[0] ?? ''
  if (/[{}]/.test(path.replace(/\{[^{}?#/]+\}/g, '')) || /[{};]/.test(parsed.search))
    return '请检查查询参数编码，仅在路径中使用 {名称} 占位符'
  if (a.params.length > 1000 || a.assertions.length > 200) return '单条用例最多 1000 个参数和 200 条断言'
  if (a.body.length > 0 && new TextEncoder().encode(a.body).length > 2 * 1024 * 1024) return '请求体不能超过 2 MB'
  if (a.body.trim() && ['GET', 'HEAD'].includes(a.method)) return 'GET 和 HEAD 请使用查询参数并清空请求体'
  if (a.auth === 'apiKey' && !validHeader(a.authHeader)) return '请填写有效的 API Key 请求头名称'
  if (
    a.params.some(
      (p) =>
        p.in === 'header' &&
        (!validHeader(p.name.trim()) ||
          [...p.value].some((c) => (c.charCodeAt(0) < 32 && c !== '\t') || c.charCodeAt(0) === 127)),
    )
  )
    return '请检查请求头名称和值，不能覆盖主机或传输控制字段'
  if (a.params.some((p) => p.in === 'path' && (p.value === '.' || p.value === '..'))) return '路径参数不能为 . 或 ..'
  if (a.params.some((p) => !p.name.trim())) return '请补充参数名称或移除空行'
  const sensitive =
    /^(?:(?:x[-_])?(?:api[-_]?key|auth(?:orization)?|(?:access[-_]?|refresh[-_]?)?token|secret|password|passwd)|cookie|set-cookie|proxy-authorization|client[-_]?secret)$/i
  if (
    a.params.some(
      (p) =>
        sensitive.test(p.name.trim()) ||
        (p.in === 'header' && a.auth === 'apiKey' && p.name.trim().toLowerCase() === a.authHeader.toLowerCase()),
    ) ||
    [...parsed.searchParams.keys()].some((k) => sensitive.test(k))
  )
    return '请在「认证」中设置密钥，移除地址或参数中的凭据'
  for (const [i, c] of a.assertions.entries()) {
    if (c.disabled) continue
    const prefix = '第 ' + (i + 1) + ' 条断言 · '
    if (c.kind === 'status' && !c.value.split(',').every((code) => /^(?:[1-5]\d\d|2xx)$/i.test(code.trim())))
      return prefix + '请填写状态码或 2xx，多个状态码使用逗号分隔'
    if (c.kind === 'time' && (!/^\d+$/.test(c.value) || Number(c.value) <= 0 || !Number.isSafeInteger(Number(c.value))))
      return prefix + '请填写正整数毫秒值'
    if (['exists', 'equals'].includes(c.kind) && c.path !== '$' && !fieldPattern.test(c.path))
      return prefix + '请填写字段路径，如 data.list[0].id'
    if (c.kind === 'equals' && !c.value.trim()) return prefix + '请填写预期值'
  }
  return jsonError(a.body)
}
export function apiPreviewURL(url: string, a: APIRequest) {
  const rendered = url.replace(/\{([^{}?#/]+)\}/g, (key: string, name: string) => {
    const p = a.params.find((p) => p.in === 'path' && p.name === name)
    return p?.value ? encodeURIComponent(p.value) : key
  })
  const params = new URLSearchParams()
  for (const p of a.params) if (p.in === 'query' && !p.disabled && p.name.trim()) params.append(p.name.trim(), p.value)
  params.sort()
  return rendered + (params.size ? (url.includes('?') ? '&' : '?') + params.toString() : '')
}
