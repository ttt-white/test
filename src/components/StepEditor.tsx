import { appName } from '@/brand'
import { useAction } from '@/lib/useAction'
import { Workbench, type LatestCase, type TestCase } from '@/mygo'
import { Clipboard, CodeXml, FileCode, Sparkles } from 'lucide-react'
import { lazy, memo, Suspense, useRef, useState } from 'react'
import { Confirm, Segment } from './shared'
import { Button } from './ui/button'
import { Field, FieldLabel } from './ui/field'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'
const YamlEditor = lazy(() => import('./YamlEditor').then((m) => ({ default: m.YamlEditor })))
const ScriptEditor = lazy(() => import('./ScriptEditor'))
const modes = [
  { value: 'ai', label: 'AI 操作', icon: Sparkles },
  { value: 'script', label: 'Playwright 脚本', icon: CodeXml },
  { value: 'yaml', label: 'YAML', icon: FileCode },
]
interface Props {
  ego: boolean
  draft: TestCase
  edit: (draft: TestCase) => void
  latest: LatestCase | undefined
  onError: (e: unknown) => void
}
export const StepEditor = memo(function StepEditor({ ego, draft, edit, latest, onError }: Props) {
  const [confirm, setConfirm] = useState<'generated' | 'sample' | null>(null)
  const [reading, setReading] = useState(false)
  const [copied, setCopied] = useState(false)
  const numbers = useRef<HTMLDivElement>(null)
  const source = latest?.scriptRun ? latest : undefined
  const scriptKey = ego ? 'egoScript' : 'script'
  const body = draft[scriptKey]
  const scriptModes = ego ? modes.map((item) => (item.value === 'script' ? { ...item, label: 'ego lite 脚本' } : item)) : modes
  const script = draft.mode === 'script'
  const currentDraft = useAction(() => draft)
  // Load sample scripts only on demand. Switching modes must preserve a
  // hand-written script, even if a previous recording is available.
  async function changeScript(action: 'generated' | 'sample' | 'switch', confirmed = false) {
    setReading(true)
    try {
      const { default: examples } = await import('../../e2e/examples.json')
      const current = currentDraft()
      if (current.id !== draft.id || current.url !== draft.url) return
      const builtIn = examples.find((c) => c.id === current.id && c.url === current.url)
      const value = current[scriptKey]
      const manual = !!value.trim() && value !== builtIn?.[scriptKey]
      if (action !== 'switch' && manual && !confirmed) {
        setConfirm(action)
        return
      }
      let code = value
      if (source && (action === 'generated' || (action === 'switch' && !ego && !manual))) {
        code = await Workbench.generatedScript(source.scriptRun, source.scriptIndex)
      } else if (action === 'sample' || (action === 'switch' && builtIn && !value)) {
        code = builtIn?.[scriptKey] ?? examples[0]![scriptKey]
      }
      const latest = currentDraft()
      if (latest.id === current.id && latest.url === current.url && latest[scriptKey] === value)
        edit({ ...latest, mode: 'script', [scriptKey]: code })
    } catch (e) {
      onError(e)
    } finally {
      setReading(false)
    }
  }
  function mode(next: string) {
    if (next === 'yaml') {
      if (draft.yaml) edit({ ...draft, mode: 'yaml' })
      else {
        setReading(true)
        void import('@/lib/yamlEngine')
          .then(({ fromSteps }) => {
            const current = currentDraft()
            edit({ ...current, mode: 'yaml', yaml: fromSteps(current) })
          })
          .catch(onError)
          .finally(() => setReading(false))
      }
      return
    }
    if (next === 'script' && (!body || (!ego && source))) void changeScript('switch')
    else edit({ ...draft, mode: next })
  }
  return (
    <>
      <div className="step-heading">
        <Segment label="操作步骤执行方式" options={scriptModes} value={draft.mode} disabled={reading} onChange={mode} />
        <div className="code-actions">
          {reading && <Spinner />}
          {!ego && source && (
            <Button size="sm" variant="ghost" disabled={reading} onClick={() => void changeScript('generated')}>
              <FileCode data-icon="inline-start" />
              {script ? '载入最近生成' : '使用生成脚本'}
            </Button>
          )}
          {script && (ego || !source) && (
            <Button size="sm" variant="ghost" disabled={reading} onClick={() => void changeScript('sample')}>
              填入示例
            </Button>
          )}
          {script && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!body}
              onClick={() => {
                void navigator.clipboard
                  .writeText(body)
                  .then(() => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1500)
                  })
                  .catch(onError)
              }}
            >
              <Clipboard data-icon="inline-start" />
              {copied ? '已复制' : '复制脚本'}
            </Button>
          )}
        </div>
      </div>
      {draft.mode === 'yaml' ? (
        <Suspense fallback={<Spinner />}>
          <YamlEditor draft={draft} edit={edit} onError={onError} />
        </Suspense>
      ) : script ? (
        <div className="code-block">
          {ego ? (
            <p>
              自动打开网址。使用 <code>page.snapshot()</code>、<code>page.fill()</code>、<code>page.click()</code> 和 Node 的{' '}
              <code>assert</code> 断言。
            </p>
          ) : (
            <p>
              自动打开目标网址，可直接使用 <code>page</code>、<code>expect</code>、<code>test</code> 和 <code>context</code>
              。将断言写在脚本内。
            </p>
          )}
          <Suspense fallback={<Spinner />}>
            <ScriptEditor key={scriptKey} ego={ego} value={body} onChange={(value) => edit({ ...draft, [scriptKey]: value })} />
          </Suspense>
          <p>
            {ego
              ? '脚本在 ego lite 中执行，与 Playwright 脚本分开保存。只运行可信代码。'
              : 'JavaScript / TypeScript 在本机执行，无需模型。请只运行可信脚本，核对生成的定位和断言。'}
          </p>
        </div>
      ) : (
        <>
          <Field>
            <FieldLabel htmlFor="case-steps">
              操作步骤 <span>每行一个操作 · 运行后生成 Playwright 脚本</span>
            </FieldLabel>
            <div className="steps-box">
              <div className="line-numbers" ref={numbers} aria-hidden="true">
                {draft.steps.split('\n').map((_, i) => (
                  <span key={i}>{i + 1}</span>
                ))}
              </div>
              <Textarea
                id="case-steps"
                wrap="off"
                spellCheck={false}
                placeholder={'例如，在搜索框中输入 ' + appName}
                value={draft.steps}
                onScroll={(e) => {
                  if (numbers.current) numbers.current.scrollTop = e.currentTarget.scrollTop
                }}
                onChange={(e) => edit({ ...draft, steps: e.target.value })}
              />
            </div>
          </Field>
          <Field>
            <FieldLabel htmlFor="case-expected">预期结果</FieldLabel>
            <Textarea
              id="case-expected"
              placeholder="描述执行完所有操作后，页面应该呈现的结果"
              value={draft.expected}
              onChange={(e) => edit({ ...draft, expected: e.target.value })}
            />
          </Field>
        </>
      )}
      {confirm && (
        <Confirm
          title="替换当前脚本？"
          description="将用所选脚本替换编辑区内容。原来的中文操作和预期会保留，保存后才会写入用例。"
          action="替换脚本"
          onClose={() => setConfirm(null)}
          onConfirm={() => void changeScript(confirm, true)}
        />
      )}
    </>
  )
})
