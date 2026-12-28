import { desktop, errorText, running, saveCase } from '@/desktop'
import { useRunDetail } from '@/lib/history'
import { projectOptions } from '@/lib/projects'
import { legacyTrialLimit, readReplanning, replanningInput, replanningLabel } from '@/lib/replanning'
import { playwrightSpec, trialName, trialPlan, missingAssertion, addVisibleCheck } from '@/lib/promptTrial'
import { fromSteps, parse } from '@/lib/yamlEngine'
import { Workbench, type LaunchRequest, type PromptTrial, type Run, type TaskBoard, type TestCase, type Workspace } from '@/mygo'
import '@/styles/trial.css'
import {
  CheckCircle2,
  Clipboard,
  CodeXml,
  Download,
  EyeOff,
  FileCode,
  ListChecks,
  Monitor,
  Play,
  Save,
  Sparkles,
  Square,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { LaunchPreview } from './Presets'
import { ReplanningField } from './ReplanningField'
import { Message, Picker, Segment, Status } from './shared'
import { Button } from './ui/button'
import { Field, FieldGroup, FieldLabel } from './ui/field'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import { Textarea } from './ui/textarea'

const ScriptEditor = lazy(() => import('./ScriptEditor'))
const browsers = [
  { value: 'headed', label: '可视化', icon: Monitor },
  { value: 'headless', label: '无头', icon: EyeOff },
]
const formats = [
  { value: 'script', label: 'Playwright', icon: CodeXml },
  { value: 'yaml', label: 'Midscene YAML', icon: FileCode },
]
interface Props {
  library: Workspace
  board: TaskBoard
  refresh: () => Promise<Workspace>
  onNotice: (text: string) => void
  onTrack: (run: Run) => void
  onHistory: (id: string) => void
  onModels: () => void
  onOpen: (row: TestCase, browser: string) => void
  dirty: boolean
  active: boolean
}

function asCase(trial: PromptTrial): TestCase {
  return {
    id: '',
    name: trialName(trial.steps),
    url: trial.url,
    steps: trial.steps,
    expected: trial.expected,
    mode: 'ai',
    script: '',
    egoScript: '',
    yaml: '',
  }
}

function useTrialRun(id: string, board: TaskBoard, onError: (e: unknown) => void) {
  const live = board.active.find((r) => r.id === id)
  const detail = useRunDetail(live ? '' : id, board.revision, onError)
  return live ?? detail
}

function Progress({ run, onHistory, onError }: { run: Run; onHistory: Props['onHistory']; onError: (e: unknown) => void }) {
  const row = run.cases[0]
  const live = running(run.status)
  const failure = row?.error || run.error
  return (
    <div className="trial-progress">
      <div className="trial-row" role="status">
        <strong>{row?.mode === 'script' ? '脚本复跑' : '业务试跑'}</strong>
        <Status status={run.status} />
        {live ? (
          <Button
            size="xs"
            variant="destructive"
            disabled={run.status === 'stopping'}
            onClick={() => void Workbench.stopRun(run.id).catch(onError)}
          >
            <Square data-icon="inline-start" />
            停止
          </Button>
        ) : (
          <Button size="xs" variant="outline" onClick={() => onHistory(run.id)}>
            查看报告
          </Button>
        )}
      </div>
      {run.replanningLimit != null && <p>本次每步重新规划上限 · {replanningLabel(run.replanningLimit)}</p>}
      {!!row?.steps.length && (
        <ol>
          {row.steps.map((step, index) => (
            <li key={index}>
              <Status compact status={step.status || 'passed'} />
              <span>{step.text}</span>
            </li>
          ))}
        </ol>
      )}
      {failure && <Message>{failure}</Message>}
      {!live && run.status !== 'passed' && (
        <p>
          {row?.mode === 'script'
            ? '修改脚本后可再次复跑。'
            : row?.failureKind === '规划上限' || failure.includes('重新规划上限')
              ? '请检查是否重复操作同一控件。可以分行描述步骤或调整重新规划上限，确认操作可以重复后再试。'
              : '请调整提示词或通过条件，确认操作可以重复后再试。'}
        </p>
      )}
    </div>
  )
}

export default function TrialPage(props: Props) {
  const { board, library, active, onTrack, onOpen, dirty } = props
  const [url, setURL] = useState('')
  const [prompt, setPrompt] = useState('')
  const [outcome, setOutcome] = useState('')
  const [browser, setBrowser] = useState('headed')
  const [planning, setPlanning] = useState(() => replanningInput())
  const override = readReplanning(planning)
  const fallback = library.legacyPlanning ? legacyTrialLimit(localStorage) : library.replanningLimit
  const limit = override ?? fallback ?? 0
  const [attempt, setAttempt] = useState<{ id: string; trial: PromptTrial; browser: string }>()
  const [request, setRequest] = useState<LaunchRequest>()
  const [check, setCheck] = useState<{ id: string; script: string }>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  if (!active && request) setRequest(undefined)
  const { trial, issue, explicit } = trialPlan(url, prompt, outcome)
  const fail = useCallback((e: unknown) => setError(errorText(e)), [])
  const run = useTrialRun(attempt?.id || '', board, fail)
  const verification = useTrialRun(check?.id || '', board, fail)
  const busy =
    saving ||
    !!request ||
    (!!attempt && (run === undefined || running(run?.status))) ||
    (!!check && (verification === undefined || running(verification?.status)))
  const changed =
    attempt &&
    (browser !== attempt.browser ||
      trial.url !== attempt.trial.url ||
      trial.steps !== attempt.trial.steps ||
      trial.expected !== attempt.trial.expected)
  const passed = run?.status === 'passed' && run.cases[0]?.status === 'passed'
  function preview(script?: string) {
    setError('')
    if (issue) {
      setError(issue)
      return
    }
    if (!script && override === null) return
    const input =
      script && attempt
        ? { ...trial, script, trialRunID: attempt.id }
        : override !== undefined || library.legacyPlanning
          ? { ...trial, replanningLimit: limit }
          : trial
    setRequest({ trial: input, workers: 1, browser })
  }
  function started(result: Run) {
    const input = request!.trial!
    if (input.script) setCheck({ id: result.id, script: input.script })
    else {
      setAttempt({ id: result.id, trial: input, browser })
      setCheck(undefined)
    }
    onTrack(result)
  }
  return (
    <main className="trial-page" hidden={!active}>
      <div className="trial-layout">
        <section className="surface trial-input">
          <div className="trial-row">
            <h2>
              <Sparkles />
              描述业务
            </h2>
            <Button size="xs" variant="ghost" onClick={props.onModels}>
              模型配置
            </Button>
          </div>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="trial-url">目标网址</FieldLabel>
              <Input
                id="trial-url"
                type="url"
                disabled={busy}
                spellCheck={false}
                placeholder={trial.url || 'https://example.com'}
                value={url}
                onChange={(e) => {
                  setURL(e.target.value)
                  setError('')
                }}
              />
            </Field>
            <Field>
              <div className="trial-row">
                <FieldLabel htmlFor="trial-prompt">业务提示词</FieldLabel>
                {!prompt && !url && !outcome && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setURL('https://demo.playwright.dev/todomvc/')
                      setPrompt('新增待办「准备周报」并按回车，验证待办列表中出现「准备周报」')
                      setError('')
                    }}
                  >
                    填入示例
                  </Button>
                )}
              </div>
              <Textarea
                id="trial-prompt"
                disabled={busy}
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value)
                  setError('')
                }}
                placeholder="搜索无线耳机，打开第一个商品，验证详情页显示「加入购物车」"
              />
              <p>可以写「打开 网址，执行操作，验证结果」。复杂操作可分行写。请勿在提示词中填写密码。</p>
            </Field>
            <Field>
              <FieldLabel htmlFor="trial-expected">
                通过条件 <span>选填</span>
              </FieldLabel>
              <Textarea
                id="trial-expected"
                disabled={busy}
                value={outcome}
                onChange={(e) => {
                  setOutcome(e.target.value)
                  setError('')
                }}
                placeholder={explicit || '留空时，AI 根据目标和页面可见结果判断。'}
              />
              {explicit && !outcome && <p>已从提示词提取，可在此改写。</p>}
            </Field>
            <ReplanningField trial value={planning} onChange={setPlanning} disabled={busy} />
          </FieldGroup>
          <p>
            {override !== null && <>每步{limit ? '最多重新规划 ' + limit + ' 轮' : '不限轮次'}。 </>}
            整次试跑限时 180 秒，可随时停止。更多轮次可能增加费用。
          </p>
          <div className="trial-row">
            <Segment label="试跑浏览器" value={browser} options={browsers} disabled={busy} onChange={setBrowser} />
            <Button disabled={busy || override === null} onClick={() => preview()}>
              <Play data-icon="inline-start" />
              {!desktop ? '预览试跑' : attempt ? '重新试跑' : '开始试跑'}
            </Button>
          </div>
          <p>
            {desktop
              ? '试跑会真实操作网站，并向模型发送指令和截图。'
              : '网页预览可检查步骤和通过条件。请在桌面端试跑并生成脚本。'}
          </p>
          <div className="trial-row">
            <p>{dirty ? '请先保存编辑中的用例，再转到编辑器。' : '需要网站账号或公共步骤？'}</p>
            <Button
              size="xs"
              variant="outline"
              disabled={busy || dirty}
              onClick={() => {
                if (issue) setError(issue)
                else onOpen(asCase(trial), browser)
              }}
            >
              转到用例编辑器
            </Button>
          </div>
          {error && <Message onClose={() => setError('')}>{error}</Message>}
        </section>
        <section className="surface trial-output">
          <h2>
            <ListChecks />
            试跑结果
          </h2>
          {!attempt ? (
            <div className="trial-guide">
              <div>
                <b>1</b>
                <div>
                  <strong>确认操作和通过条件</strong>
                  <p>检查目标网址、模型和最终要看到的页面内容。</p>
                </div>
              </div>
              <div>
                <b>2</b>
                <div>
                  <strong>观察 AI 执行</strong>
                  <p>失败时留在这里修改提示词。试跑只保留运行记录。</p>
                </div>
              </div>
              <div>
                <b>3</b>
                <div>
                  <strong>生成并复跑脚本</strong>
                  <p>通过后可编辑 Playwright、复制完整测试文件，或保存 Midscene YAML 用例。</p>
                </div>
              </div>
            </div>
          ) : (
            <>
              {changed && <p className="trial-warning">输入已变更，下方为上次试跑记录。请重新试跑后生成脚本。</p>}
              {run ? (
                <Progress run={run} onHistory={props.onHistory} onError={fail} />
              ) : run === undefined ? (
                <Spinner />
              ) : (
                <p>未找到试跑记录，请重新试跑。</p>
              )}
              {passed && (
                <div hidden={changed}>
                  <TrialScripts
                    key={run.id}
                    {...props}
                    trial={attempt.trial}
                    run={run}
                    busy={busy}
                    setSaving={setSaving}
                    verify={preview}
                    checkedCode={check?.script || ''}
                    verification={verification}
                  />
                </div>
              )}
            </>
          )}
        </section>
      </div>
      {active && request && (
        <LaunchPreview
          library={library}
          refresh={props.refresh}
          onNotice={props.onNotice}
          dirtyIDs={[]}
          request={request}
          close={() => setRequest(undefined)}
          onRun={started}
        />
      )}
    </main>
  )
}

function TrialScripts({
  trial,
  run,
  library,
  busy,
  setSaving,
  verify,
  checkedCode,
  verification,
  onNotice,
  onOpen,
  refresh,
  dirty,
  onHistory,
}: Props & {
  trial: PromptTrial
  run: Run
  busy: boolean
  setSaving: (v: boolean) => void
  verify: (code: string) => void
  checkedCode: string
  verification: Run | null | undefined
}) {
  const [script, setScript] = useState('')
  const [text, setText] = useState('')
  const [format, setFormat] = useState('script')
  const [name, setName] = useState(trialName(trial.steps))
  const [project, setProject] = useState('root')
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [generationError, setGenerationError] = useState('')
  const fail = (e: unknown) => setError(errorText(e))
  useEffect(() => {
    let stale = false
    void Workbench.generatedScript(run.id, 0)
      .then((code) => {
        if (!code.trim()) throw Error('未找到可转换的操作记录')
        if (!stale) {
          setScript(code)
          setLoaded(true)
        }
      })
      .catch((e) => {
        if (!stale) setGenerationError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [run.id, attempt])
  const yaml = 'web:\n  url: ' + JSON.stringify(trial.url) + '\n' + fromSteps({ ...trial, name })
  const isYaml = format === 'yaml'
  const body = isYaml ? yaml : script
  const incomplete = /^\s*throw new Error\(['"](?:请|本次运行未到达断言)/m.test(script)
  const verified = verification?.status === 'passed' && verification.cases[0]?.status === 'passed' && checkedCode === script
  async function save() {
    setSaving(true)
    setError('')
    try {
      if (isYaml) parse(yaml)
      const row = await saveCase(
        {
          ...asCase(trial),
          name: name.trim(),
          mode: format,
          projectID: project === 'root' ? '' : project,
          script: isYaml ? '' : script,
          yaml: isYaml ? yaml : '',
        },
        null,
      )
      onNotice('已另存为新用例 · ' + row.name)
      try {
        await refresh()
      } catch (e) {
        setError('用例已保存，刷新失败 · ' + errorText(e))
        return
      }
      if (!dirty) onOpen(row, run.browser)
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }
  async function exportCode(file: boolean) {
    try {
      if (isYaml) parse(yaml)
      const title = name.trim() || trialName(trial.steps)
      const content = isYaml ? yaml : playwrightSpec(title, trial.url, script)
      if (file) {
        const filename = title.replace(/[\\/:*?"<>|]/g, '-')
        const saved = isYaml ? await Workbench.exportYAML(filename, content) : await Workbench.exportPlaywright(filename, content)
        if (saved) onNotice(isYaml ? '已导出 YAML' : '已导出 Playwright 测试文件')
        return
      }
      await navigator.clipboard.writeText(content)
      onNotice(isYaml ? '已复制 YAML' : '已复制完整的 Playwright 测试文件内容')
    } catch (e) {
      fail(e)
    }
  }
  return (
    <div className="trial-scripts">
      <div className="trial-row">
        <h2>
          <FileCode />
          生成脚本
        </h2>
        <Segment label="脚本格式" value={format} options={formats} onChange={setFormat} />
      </div>
      {isYaml ? (
        <p>YAML 保留原操作和断言，运行时仍会使用模型。</p>
      ) : (
        <>
          <p>{verified ? '当前脚本复跑通过。' : '工作台会自动打开网址。请检查定位和断言，复跑无需模型。'}</p>
          {generationError && (
            <Message>
              未能读取 Playwright 草稿。{generationError}。可重新读取、手动补写，或切换到 Midscene YAML 保留原步骤。
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setGenerationError('')
                  retry(attempt + 1)
                }}
              >
                重新读取
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setGenerationError('')
                  setScript(
                    "// 原操作记录不可用，请按提示词补写实际步骤。\nthrow new Error('请补充操作步骤')\n\n// 预期 · 请核对本次试跑的通过条件。\n" +
                      missingAssertion,
                  )
                  setLoaded(true)
                }}
              >
                手动补写
              </Button>
            </Message>
          )}
          {script.endsWith(missingAssertion) ? (
            <Field>
              <FieldLabel htmlFor="trial-text">复跑时应看到的文字</FieldLabel>
              <p>模型判断业务已完成。请填写能证明成功的页面文字，或在下方手动补写断言。</p>
              <div className="trial-row">
                <Input
                  id="trial-text"
                  className="flex-1"
                  placeholder="例如，保存成功"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!text.trim()}
                  onClick={() => setScript(addVisibleCheck(script, text))}
                >
                  补入断言
                </Button>
              </div>
            </Field>
          ) : (
            incomplete && <p className="trial-warning">有步骤未能转换，请补齐 throw new Error 所在行，再复跑。</p>
          )}
          {script.includes('按原窗口坐标定位') && (
            <p className="trial-warning">含坐标定位，窗口大小变化可能影响复跑。建议改为元素定位。</p>
          )}
        </>
      )}
      {isYaml || loaded ? (
        <Suspense fallback={<Spinner />}>
          <ScriptEditor key={format} isYaml={isYaml} readOnly={isYaml} value={body} onChange={setScript} />
        </Suspense>
      ) : (
        !generationError && <Spinner />
      )}
      <div className="trial-row">
        <Button size="sm" variant="outline" disabled={!body.trim()} onClick={() => void exportCode(false)}>
          <Clipboard data-icon="inline-start" />
          复制
        </Button>
        <Button size="sm" variant="outline" disabled={!body.trim()} onClick={() => void exportCode(true)}>
          <Download data-icon="inline-start" />
          {isYaml ? '导出 YAML' : '导出 .spec.ts'}
        </Button>
        {!isYaml && (
          <Button size="sm" disabled={busy || !script.trim() || incomplete} onClick={() => verify(script)}>
            <Play data-icon="inline-start" />
            复跑脚本
          </Button>
        )}
      </div>
      {!isYaml && verification && (
        <>
          {checkedCode !== script && <p className="trial-warning">脚本已修改，下方为旧版本复跑记录。</p>}
          <Progress run={verification} onHistory={onHistory} onError={fail} />
        </>
      )}
      <FieldGroup className="trial-save">
        <Field>
          <FieldLabel htmlFor="trial-name">用例名称</FieldLabel>
          <Input id="trial-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel>所属项目组</FieldLabel>
          <Picker
            label="试跑所属项目组"
            value={project}
            onChange={setProject}
            options={[{ label: '未分组', value: 'root' }, ...projectOptions(library.projects)]}
          />
        </Field>
      </FieldGroup>
      <div className="trial-row">
        <p>
          {!isYaml &&
            (verified ? (
              <>
                <CheckCircle2 />
                已验证
              </>
            ) : (
              '当前脚本尚未通过复跑'
            ))}
        </p>
        <Button size="sm" variant="outline" disabled={busy || !name.trim() || !body.trim()} onClick={() => void save()}>
          <Save data-icon="inline-start" />
          另存为新用例
        </Button>
      </div>
      {error && <Message onClose={() => setError('')}>{error}</Message>}
    </div>
  )
}
