import '@/styles/yaml.css'
import { lazy, Suspense, useRef, useState, useMemo } from 'react'
import { Clipboard, Download, FileInput, RefreshCw } from 'lucide-react'
import { fromSteps, parse as parseYaml } from '@/lib/yamlEngine'
import { appName } from '@/brand'
import { desktop, errorText } from '@/desktop'
import { Workbench, type TestCase } from '@/mygo'
import { Button } from './ui/button'
import { Spinner } from './ui/spinner'
import { Confirm } from './shared'

const ScriptEditor = lazy(() => import('./ScriptEditor'))
interface Props {
  draft: TestCase
  edit: (item: TestCase) => void
  onError: (e: unknown) => void
}
function summary(source: string) {
  try {
    const plan = parseYaml(source)
    return { plan, error: '' }
  } catch (e) {
    return { plan: null, error: errorText(e) }
  }
}
export function YamlEditor({ draft, edit, onError }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [replacement, setReplacement] = useState<TestCase | null>(null)
  const [notice, setNotice] = useState('')
  const { plan, error } = summary(draft.yaml)
  const { name, steps, expected } = draft
  const template = useMemo(() => fromSteps({ name, steps, expected }), [name, steps, expected])
  function change(yaml: string, replace = false) {
    const { plan } = summary(yaml)
    const next = {
      ...draft,
      yaml,
      url: plan?.url || draft.url,
      name: replace && !draft.name ? plan?.tasks[0]?.name || '' : draft.name,
    }
    if (replace && draft.yaml.trim() && draft.yaml !== template && draft.yaml !== yaml) setReplacement(next)
    else edit(next)
  }
  function notify(text: string) {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 1800)
  }
  async function read(selected: File) {
    if (!/\.ya?ml$/i.test(selected.name) || selected.size > 512 * 1024)
      throw new Error('请导入不超过 512 KB 的 .yaml 或 .yml 文件')
    change(await selected.text(), true)
  }
  async function exportFile() {
    if (!plan) return
    const name = (draft.name.trim() || appName).replace(/[/\\:]/g, '-')
    const body =
      plan.url || !draft.url ? draft.yaml : `web:\n  url: ${JSON.stringify(draft.url)}\n` + draft.yaml.replace(/^\s*---\s*\n/, '')
    if (desktop) {
      if (!(await Workbench.exportYAML(name, body))) return
    } else {
      const a = document.createElement('a')
      const url = URL.createObjectURL(new Blob([body], { type: 'application/yaml;charset=utf-8' }))
      a.href = url
      a.download = name + '.yaml'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    }
    notify('已导出')
  }
  return (
    <div className="code-block">
      <div className="yaml-tools">
        <p>{plan?.url ? '目标网址由 YAML 指定' : '使用上方目标网址'} · 按 tasks 和 flow 顺序执行</p>
        <div className="code-actions">
          <input
            hidden
            type="file"
            accept=".yaml,.yml"
            ref={file}
            aria-label="选择 YAML 文件"
            onChange={(event) => {
              const selected = event.target.files?.[0]
              event.target.value = ''
              if (selected) void read(selected).catch(onError)
            }}
          />
          <Button variant="ghost" size="sm" onClick={() => change(template, true)} disabled={template === draft.yaml}>
            <RefreshCw />
            {draft.steps || draft.expected ? '从中文步骤生成' : '填入示例'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => file.current?.click()}>
            <FileInput />
            导入
          </Button>
          <Button variant="ghost" size="sm" disabled={!plan} onClick={() => void exportFile().catch(onError)}>
            <Download />
            导出
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!draft.yaml}
            onClick={() =>
              void navigator.clipboard
                .writeText(draft.yaml)
                .then(() => notify('已复制'))
                .catch(onError)
            }
          >
            <Clipboard />
            复制
          </Button>
        </div>
      </div>
      <Suspense fallback={<Spinner />}>
        <ScriptEditor isYaml value={draft.yaml} onChange={(value) => change(value)} />
      </Suspense>
      <div className="yaml-hint" aria-live="polite">
        {error ? (
          <span className="failure-text">{error}</span>
        ) : (
          plan && (
            <>
              <span>
                {plan.tasks.length} 个任务 · {plan.steps} 步
              </span>
              <span className={plan.model ? '' : 'pass-text'}>{plan.model ? '使用当前模型，可能产生费用' : '无需模型密钥'}</span>
            </>
          )
        )}
        <span className="pass-text">{notice}</span>
      </div>
      {replacement && (
        <Confirm
          title="替换当前 YAML？"
          description="当前 YAML 的修改会被替换，中文步骤和 Playwright 脚本会保留。"
          action="替换 YAML"
          onClose={() => setReplacement(null)}
          onConfirm={() => edit(replacement)}
        />
      )}
    </div>
  )
}
