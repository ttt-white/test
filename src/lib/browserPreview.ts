import type { LaunchRequest, RunPreview, Workspace } from '../mygo.ts'
import { apiPending, apiPreviewURL, apiSaveIssue, apiWrite, mixedMessage } from './api.ts'
import { testRows } from './data.ts'
import { checkDataLinks } from './sharedAssets.ts'

// The browser can preview local data without starting a runner or accessing credentials.
export function browserPreview(data: Workspace, request: LaunchRequest): RunPreview {
  if (request.trial) {
    const { url, steps, expected, script } = request.trial
    const row = {
      id: 'trial',
      name: script ? '脚本复跑' : '提示词试跑',
      url,
      steps,
      expected,
      mode: script ? 'script' : 'ai',
      script: script || '',
      egoScript: '',
      yaml: '',
    }
    const replanningLimit = request.trial.replanningLimit ?? data.replanningLimit ?? 0
    return browserPreview(
      { ...data, cases: [row], replanningLimit },
      { caseIDs: [row.id], browser: request.browser || 'headed', workers: 1 },
    )
  }
  const suite = data.suites?.find((s) => s.id === request.suiteID)
  if (request.suiteID && !suite) throw Error('套件已不存在')
  if (suite?.flow || request.flows?.length) throw Error('请在桌面端生成并预览调用动线')
  const environmentID = request.environmentID || suite?.environmentID
  const env = data.environments?.find((e) => e.id === environmentID)
  if (environmentID && environmentID !== 'original' && !env) throw Error('环境已不存在')
  const byID = new Map(data.cases.map((c) => [c.id, c]))
  let remaining = 10000
  const unmapped = new Set<string>()
  const cases = (suite?.caseIDs ?? request.caseIDs ?? []).flatMap((id) => {
    const row = byID.get(id)
    if (!row) throw new Error('有用例已失效，请先编辑套件')
    const source = new URL(row.url).origin
    const target = env?.mappings.find((m) => m.from === source)?.to
    if (env && !target) unmapped.add(source)
    const url = target ? row.url.replace(/^https?:\/\/[^/?#]+/i, () => target) : row.url
    const records = row.data ? testRows(row.data) : undefined
    const count = records?.length ?? 1
    const profiles = suite?.profiles?.length ? suite.profiles : [undefined]
    remaining -= profiles.length * count
    if (remaining < 0) throw Error('展开后超过 10000 条，请拆分套件或数据集')
    if (row.data || row.datasetID) checkDataLinks(row, data)
    if (profiles.some((p) => p && p.engine !== 'chromium') && (row.mode !== 'script' || row.hasLogin))
      throw Error('Firefox 和 WebKit 目前仅支持未绑定网站账号的 Playwright 脚本')
    const issue = row.api
      ? apiSaveIssue(row) || apiPending(row)
      : target && source !== target && row.hasLogin
        ? '已绑定网站账号，不能跨站点运行'
        : ''
    return Array.from({ length: count }, (_, i) =>
      profiles.map((profile, j) => ({
        ...(profile ? { profile } : {}),
        id: (row.data ? id + '~' + i : id) + (profile ? '@' + j : ''),
        baseID: id,
        name:
          (row.data ? row.name + ' · 数据 ' + (i + 1) : row.name) +
          (profile
            ? ' · ' +
              profile.engine +
              ' ' +
              profile.width +
              '×' +
              profile.height +
              ' ' +
              (profile.color === 'light' ? '浅色' : '深色')
            : ''),
        mode: row.mode,
        ...(row.api ? { method: row.api.method, write: apiWrite(row.api.method) } : {}),
        url: row.api ? apiPreviewURL(url, row.api, records?.[i]) : url,
        source,
        version: '',
        login: !!row.hasLogin,
        usesAI: row.mode === 'ai',
        changed: false,
        issue,
      })),
    ).flat()
  })
  const hasAPI = cases.some((c) => c.mode === 'api')
  if (hasAPI && !cases.every((c) => c.mode === 'api')) throw Error(mixedMessage)
  return {
    cases,
    ...(cases.some((c) => c.usesAI) && data.replanningLimit != null ? { replanningLimit: data.replanningLimit } : {}),
    unmapped: [...unmapped],
    mockCount: suite?.checks?.mocks?.length ?? 0,
    visual: !!suite?.checks?.visual,
    suite: suite?.name ?? '',
    environment: env?.name ?? '',
    browser: hasAPI ? 'api' : request.browser || suite?.browser || 'headed',
    workers: Math.min(cases.length, request.workers || suite?.workers || 1),
    model: '',
    previousModel: '',
    previewKey: '',
  }
}
