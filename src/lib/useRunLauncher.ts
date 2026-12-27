import { useMemo, useState } from 'react'
import { desktop, previewMessage, saveCase } from '@/desktop'
import { Workbench, type EnvInfo, type LaunchRequest, type LoginChange, type Run, type TestCase, type Workspace } from '@/mygo'
import { isTodoExample } from '../../e2e/todo'
import { batchPlan, readWorkerLimits, workerKeys, workerLimit } from './concurrency'
import { rowCount } from './data'
import { projectTree } from './projects'
import { runtimeError } from './runtime'
import { useAction } from './useAction'
import type { useCaseEditor } from './useCaseEditor'
import { useYaml, localOnly } from './useYaml'

type Options = {
  lib: Workspace
  editor: ReturnType<typeof useCaseEditor>
  apiOnly: boolean
  browser: string
  apiEnvironment: string
  limit: number
  refresh: () => Promise<Workspace>
  setNotice: (text: string) => void
  setEnv: (env: EnvInfo) => void
  setLaunch: (request: LaunchRequest) => void
  setMissing: (missing: boolean) => void
  onSmoke: (run: Run) => void
  showError: (error: unknown) => void
}
export function useRunLauncher({
  lib,
  editor,
  apiOnly,
  browser,
  apiEnvironment,
  limit,
  refresh,
  setNotice,
  setEnv,
  setLaunch,
  setMissing,
  onSmoke,
  showError,
}: Options) {
  const { draft, checked, cases, dirty, login, savedDraft } = editor
  const ego = browser === 'ego'
  const [starting, setStarting] = useState(false)
  const [limits, setLimits] = useState(() => ({
    ...readWorkerLimits(localStorage),
    api: workerLimit(localStorage.getItem('midscene.api.workers')) ?? 1,
  }))
  const selection = useMemo(() => new Set(checked), [checked])
  const engine = apiOnly ? 'api' : ego ? 'ego' : 'chromium'
  function setConcurrency(n: number) {
    setLimits((prev) => ({ ...prev, [engine]: n }))
    localStorage.setItem(engine === 'api' ? 'midscene.api.workers' : workerKeys[engine], String(n))
  }
  // Only the focused row can be edited. Keep all other data validation and
  // YAML summaries off the typing path, including when a whole group is checked.
  const savedSelection = useMemo(
    () => (checked.length ? cases.filter((c) => selection.has(c.id) && c.id !== draft?.id) : []),
    [cases, checked.length, selection, draft?.id],
  )
  const focused = draft && (!checked.length || selection.has(draft.id)) ? draft : null
  const savedRows = useMemo(() => savedSelection.reduce((total, c) => total + rowCount(c.data), 0), [savedSelection])
  const data = focused?.data
  const focusedRows = useMemo(() => rowCount(data), [data])
  const canRun = !!focused || savedSelection.length > 0
  const executionCount = savedRows + (focused ? focusedRows : 0)
  const hasYaml = useMemo(() => savedSelection.some((c) => c.mode === 'yaml'), [savedSelection])
  const yaml = useYaml(hasYaml || focused?.mode === 'yaml', showError)
  const savedLocal = useMemo(() => savedSelection.every((c) => localOnly(c, yaml)), [savedSelection, yaml])
  const scriptsOnly = canRun && savedLocal && (!focused || localOnly(focused, yaml))
  const needsSDK = useMemo(() => savedSelection.some((c) => c.mode === 'yaml' || c.mode === 'ai'), [savedSelection])
  const usesSDK = needsSDK || focused?.mode === 'yaml' || focused?.mode === 'ai'
  const example = useMemo(() => savedSelection.some(isTodoExample), [savedSelection])
  const hasExample = ego && (example || (!!focused && isTodoExample(focused)))
  const workers = limits[engine]
  const plan = batchPlan(executionCount, Math.min(workers, limit))
  async function save(row: TestCase, change: LoginChange | null) {
    const item = { ...row, name: row.name.trim(), url: row.url.trim(), steps: row.steps.trim(), expected: row.expected.trim() }
    if (item.mode === 'yaml') item.url = (await import('./yamlEngine')).parse(item.yaml).url || item.url
    if (!item.name || !item.url) throw new Error('请填写用例名称和目标网址')
    if (item.mode === 'script') {
      if (!(ego ? item.egoScript : item.script).trim()) throw new Error(ego ? '请填写 ego lite 脚本' : '请填写 Playwright 脚本')
    } else if (item.mode === 'ai' && (!item.steps || !item.expected)) throw new Error('请填写操作步骤和预期结果')
    if (!URL.canParse(item.url) || !/^https?:\/\//i.test(item.url) || new URL(item.url).username || new URL(item.url).password)
      throw new Error('请填写不含账号密码的完整 HTTP 或 HTTPS 网址')
    const saved = await saveCase(item, change)
    savedDraft(row, saved)
    await refresh()
    showError('')
    setNotice('用例已保存')
    return saved
  }
  const [webEnvironment, setWebEnvironment] = useState('original')
  async function start(smoke = false, explicit?: string[]) {
    if (starting) return
    showError('')
    if (!desktop && smoke) {
      showError(previewMessage)
      return
    }
    setStarting(true)
    try {
      let ids: string[] = []
      if (!smoke) {
        const selected = explicit ?? checked
        const idSet = explicit ? new Set(explicit) : selection
        const targets = explicit
          ? cases.filter((c) => idSet.has(c.id)).map((c) => (draft?.id === c.id ? draft : c))
          : focused
            ? [focused, ...savedSelection]
            : savedSelection
        const parser = targets.some((c) => c.mode === 'yaml') ? await import('./yamlEngine') : undefined
        for (const c of targets) if (c.mode === 'yaml') parser?.parse(c.yaml)
        if (desktop && !targets.every((c) => localOnly(c, parser)) && lib.selected === 'env') {
          const info = await Workbench.environment()
          setEnv(info)
          if (!info.ready) {
            if (runtimeError(info.message)) throw Error(info.message)
            setMissing(true)
            return
          }
        }
        const inBatch = draft && selected.includes(draft.id)
        const row = dirty && draft && (!selected.length || inBatch) ? await save(draft, login) : draft
        if (selected.length) {
          const rows = row && inBatch ? cases.map((c) => (c.id === row.id ? row : c)) : cases
          ids = projectTree(lib.projects, rows).ids.filter((id) => idSet.has(id))
        } else if (row) ids = [row.id]
        setLaunch({
          caseIDs: ids,
          browser: apiOnly ? 'api' : browser,
          workers: explicit
            ? batchPlan(
                targets.reduce((n, c) => n + rowCount(c.data), 0),
                Math.min(workers, limit),
              ).workers
            : plan.workers,
          environmentID: apiOnly ? apiEnvironment : webEnvironment,
        })
        return
      }
      const result = await Workbench.start(ids, browser, true, 1)
      onSmoke(result)
    } catch (e) {
      showError(e)
    } finally {
      setStarting(false)
    }
  }
  const runLabel =
    apiOnly && executionCount <= 1
      ? '运行接口'
      : checked.length || executionCount > 1
        ? plan.label
        : draft?.mode === 'yaml'
          ? '运行 YAML'
          : scriptsOnly
            ? '运行脚本'
            : '运行用例'
  const smoke = useAction(() => void start(true))
  const runCases = useAction((ids: string[]) => void start(false, ids))
  const run = useAction(() => void start())
  const changeWorkers = useAction(setConcurrency)
  const toolbar = useMemo(
    () => ({
      webEnvironment,
      setWebEnvironment,
      run,
      busy: starting,
      workers,
      setConcurrency: changeWorkers,
      runLabel,
      canRun,
      egoSpaces: plan.workers,
      scriptsOnly,
      engine,
      hasExample,
    }),
    [webEnvironment, run, starting, workers, changeWorkers, runLabel, canRun, plan.workers, scriptsOnly, engine, hasExample],
  )
  return { toolbar, selection, usesSDK, save, smoke, runCases }
}
