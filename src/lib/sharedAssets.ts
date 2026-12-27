import type { Dataset, SharedReview, SharedStep, TestCase, Workspace } from '../mygo.ts'
import { testRows } from './data.ts'

export function references(workspace: Workspace, asset?: SharedStep | Dataset) {
  const cases = asset?.id
    ? workspace.cases.filter((c) =>
        'kind' in asset
          ? [c.steps, c.script, c.egoScript, c.yaml].some((body) => body.includes('{{step:' + asset.id + '}}'))
          : c.datasetID === asset.id,
      )
    : []
  const ids = new Set(cases.map((c) => c.id))
  const suites = (workspace.suites ?? []).filter((s) => s.caseIDs.some((id) => ids.has(id)))
  const suiteIDs = new Set(suites.map((s) => s.id))
  const timedIDs = (workspace.timed ?? []).filter((t) => suiteIDs.has(t.suiteID)).map((t) => t.suiteID)
  const review: SharedReview = { caseIDs: [...ids], suiteIDs: [...suiteIDs], timedIDs }
  if (asset) {
    if ('kind' in asset) review.step = asset
    else review.dataset = asset
  }
  return { cases, suites, review }
}

// In browser preview, check declarative bindings without evaluating any script.
// The native service always runs its own validation before accepting a change.
export function checkDataLinks(c: TestCase, workspace: Workspace) {
  if (c.datasetID && (!c.data || !workspace.datasets?.some((d) => d.id === c.datasetID && d.data === c.data)))
    throw Error('共享数据集已变更或缺失，请重新选择或转为独立数据')
  if (c.mode === 'script') return
  const fields: string[] = []
  if (c.mode === 'api' && c.api) {
    fields.push(
      ...c.api.params.filter((p) => !p.disabled && p.in !== 'header').map((p) => p.value),
      ...(c.api.form ?? []).filter((p) => !p.disabled && !p.file).map((p) => p.value),
    )
    if (c.api.body)
      JSON.parse(c.api.body, (_, v: unknown) => {
        if (typeof v === 'string') fields.push(v)
        return v
      })
  } else {
    const text = c.mode === 'yaml' ? c.yaml : c.steps + '\n' + c.expected
    fields.push(
      text.replace(/\{\{step:([\w-]+)\}\}/g, (_, id: string) => workspace.sharedSteps?.find((s) => s.id === id)?.body ?? ''),
    )
  }
  const keys = new Set(fields.flatMap((text) => Array.from(text.matchAll(/\{\{data\.([^{}]+)\}\}/g), (m) => m[1]!)))
  if (c.mode === 'api' && c.data && !keys.size) throw Error('请为接口绑定数据列')
  if (!keys.size) return
  if (!c.data) throw Error('用例「' + c.name + '」缺少测试数据')
  for (const [index, row] of testRows(c.data).entries())
    for (const k of keys) if (!Object.hasOwn(row, k)) throw Error('「' + c.name + '」第 ' + (index + 1) + ' 行缺少数据列 ' + k)
}

export function checkReview(data: Workspace, review: SharedReview) {
  const current = review.dataset
    ? data.datasets?.find((x) => x.id === review.dataset?.id)
    : data.sharedSteps?.find((x) => x.id === review.step?.id)
  if (!current || JSON.stringify(references(data, current).review) !== JSON.stringify(review))
    throw Error('共享内容或引用已变更，请刷新后重新核对影响范围')
}
export function savePreviewDataset(data: Workspace, row: Dataset, review: SharedReview) {
  const next = { ...row, id: row.id || crypto.randomUUID(), name: row.name.trim() }
  if (!next.name || new TextEncoder().encode(next.name).length > 256 || testRows(row.data).length > 10000)
    throw Error('请检查共享数据集名称和行数，最多 10000 行')
  const items = data.datasets ?? []
  if (items.some((d) => d.id !== row.id && d.name.toLowerCase() === next.name.toLowerCase())) throw Error('共享数据集名称已存在')
  if (row.id) {
    if (review.dataset?.id !== row.id) throw Error('请重新选择共享数据集')
    checkReview(data, review)
  }
  const updated: Workspace = { ...data, datasets: !row.id ? [...items, next] : items.map((x) => (x.id === row.id ? next : x)) }
  const versions: NonNullable<Workspace['versions']> = []
  updated.cases = data.cases.map((c) => {
    if (!row.id || c.datasetID !== row.id || c.data === next.data) return c
    const copy = { ...c, data: next.data }
    checkDataLinks(copy, updated)
    versions.push({ case: c, at: Date.now(), version: '' })
    return copy
  })
  updated.versions = [...versions, ...(data.versions ?? [])]
  return { updated, next }
}
