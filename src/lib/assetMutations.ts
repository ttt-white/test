import { desktop, library, storageKey } from '@/desktop'
import { Workbench, type Dataset, type SharedReview, type SharedStep } from '@/mygo'
import { checkDataLinks, checkReview, references, savePreviewDataset } from './sharedAssets'
export async function saveShared(row: SharedStep, review: SharedReview) {
  if (desktop) return row.id ? Workbench.updateSharedStep(row, review) : Workbench.saveSharedStep(row)
  if (!row.body.trim() || row.body.includes('{{step:')) throw Error('请检查公共步骤内容，不能嵌套引用')
  const data = await library()
  if (row.id) checkReview(data, review)
  const steps = data.sharedSteps ?? []
  const item = { ...row, id: row.id || crypto.randomUUID(), name: row.name.trim(), body: row.body.trim() }
  if (
    !item.name ||
    steps.some((s) => s.kind === item.kind && s.id !== item.id && s.name.toLowerCase() === item.name.toLowerCase())
  )
    throw Error('请填写未被使用的名称')
  const next = { ...data, sharedSteps: row.id ? steps.map((s) => (s.id === row.id ? item : s)) : [...steps, item] }
  if (row.id) for (const c of references(next, item).cases) checkDataLinks(c, next)
  localStorage.setItem(storageKey, JSON.stringify(next))
  return item
}
export async function saveDataset(row: Dataset, review: SharedReview) {
  if (desktop) return Workbench.saveDataset(row, review)
  const { updated, next } = savePreviewDataset(await library(), row, review)
  localStorage.setItem(storageKey, JSON.stringify(updated))
  return next
}
export async function deleteDataset(id: string) {
  if (desktop) return Workbench.deleteDataset(id)
  const data = await library()
  if (data.cases.some((c) => c.datasetID === id)) throw Error('请先将引用该数据集的用例转为独立数据')
  localStorage.setItem(storageKey, JSON.stringify({ ...data, datasets: data.datasets?.filter((x) => x.id !== id) }))
}
export async function deleteShared(id: string) {
  if (desktop) return Workbench.deleteSharedStep(id)
  const data = await library()
  if (data.cases.some((c) => [c.steps, c.script, c.egoScript, c.yaml].some((t) => t.includes('{{step:' + id + '}}'))))
    throw Error('请先移除用例中的引用')
  localStorage.setItem(storageKey, JSON.stringify({ ...data, sharedSteps: data.sharedSteps?.filter((x) => x.id !== id) }))
}
