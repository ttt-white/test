import {lazy, Suspense, useRef,useState} from 'react'
import {CodeXml,Clipboard, FileCode, Sparkles} from 'lucide-react'
import examples from '../../e2e/examples.json'
import {Workbench,type TestCase, type Run} from '@/mygo'
import {Button} from './ui/button'
import {Field,FieldLabel} from './ui/field'
import {Textarea} from './ui/textarea'
import {Spinner} from './ui/spinner'
import {Confirm,Segment} from './shared'
import {YamlEditor} from './YamlEditor'
import {fromSteps} from '../../e2e/yaml'
const ScriptEditor=lazy(()=>import('./ScriptEditor'))
const modes=[{value:'ai',label:'AI 操作',icon:Sparkles},{value:'script',label:'Playwright 脚本',icon:CodeXml},{value:'yaml',label:'YAML',icon:FileCode}]
interface Props{draft:TestCase;edit:(draft:TestCase)=>void;runs:Run[];onError:(e:unknown)=>void}
export function StepEditor({draft,edit,runs,onError}:Props){
 const [confirm,setConfirm]=useState<'generated'|'sample'|null>(null)
 const [reading,setReading]=useState(false)
 const [copied,setCopied]=useState(false)
 const numbers=useRef<HTMLDivElement>(null)
 const source=runs.find(r=>r.replay&&r.cases.some(c=>c.id===draft.id&&(c.generated||(!c.mode&&c.status==='passed'))))
 const builtIn=examples.find(c=>c.id===draft.id&&c.url===draft.url)
 const sample=builtIn?.script??examples[0]!.script
 const hasManual=Boolean(draft.script.trim()&&draft.script!==builtIn?.script)
 const script=draft.mode==='script'
 async function apply(which:'generated'|'sample'){
  setReading(true)
  try{
   const code=which==='generated'&&source?await Workbench.generatedScript(source.id,source.cases.findIndex(c=>c.id===draft.id)):sample
   edit({...draft,mode:'script',script:code})
  }catch(e){onError(e)}finally{setReading(false)}
 }
 function replace(which:'generated'|'sample'){
  if(hasManual)setConfirm(which);else void apply(which)
 }
 function mode(next:string){
  if(next==='yaml'){edit({...draft,mode:'yaml',yaml:draft.yaml||fromSteps(draft)});return}
  if(next==='script'&&source&&!hasManual)void apply('generated')
  else if(next==='script'&&builtIn&&!draft.script)void apply('sample')
  else edit({...draft,mode:next})
 }
 return <>
  <div className="step-heading">
   <Segment label="操作步骤执行方式" options={modes} value={draft.mode} disabled={reading} onChange={mode}/>
   <div className="code-actions">
    {reading&&<Spinner/>}
    {source&&<Button size="sm" variant="ghost" disabled={reading} onClick={()=>replace('generated')}><FileCode data-icon="inline-start"/>{script?'载入最近生成':'使用生成脚本'}</Button>}
    {script&&!source&&<Button size="sm" variant="ghost" disabled={reading} onClick={()=>replace('sample')}>填入示例</Button>}
    {script&&<Button size="sm" variant="ghost" disabled={!draft.script} onClick={()=>{void navigator.clipboard.writeText(draft.script).then(()=>{setCopied(true);window.setTimeout(()=>setCopied(false),1500)}).catch(onError)}}><Clipboard data-icon="inline-start"/>{copied?'已复制':'复制脚本'}</Button>}
   </div>
  </div>
  {draft.mode==='yaml'?<YamlEditor draft={draft} edit={edit} onError={onError}/>:script?<div className="code-block">
   <p>自动打开目标网址，可直接使用 <code>page</code>、<code>expect</code>、<code>test</code> 和 <code>context</code>。将断言写在脚本内。</p>
   <Suspense fallback={<Spinner/>}><ScriptEditor value={draft.script} onChange={value=>edit({...draft,script:value})}/></Suspense>
   <p>JavaScript / TypeScript 在本机执行，无需模型。请只运行可信脚本，核对生成的定位和断言。</p>
  </div>:<>
   <Field><FieldLabel htmlFor="case-steps">操作步骤 <span>每行一个操作 · 运行后自动生成脚本</span></FieldLabel>
    <div className="steps-box"><div className="line-numbers" ref={numbers} aria-hidden="true">{draft.steps.split('\n').map((_,i)=><span key={i}>{i+1}</span>)}</div>
     <Textarea id="case-steps" wrap="off" spellCheck={false} placeholder="例如，在搜索框中输入 Midscene" value={draft.steps} onScroll={e=>{if(numbers.current)numbers.current.scrollTop=e.currentTarget.scrollTop}} onChange={e=>edit({...draft,steps:e.target.value})}/>
    </div>
   </Field>
   <Field><FieldLabel htmlFor="case-expected">预期结果</FieldLabel><Textarea id="case-expected" placeholder="描述执行完所有操作后，页面应该呈现的结果" value={draft.expected} onChange={e=>edit({...draft,expected:e.target.value})}/></Field>
  </>}
  {confirm&&<Confirm title="替换当前脚本？" description="将用所选脚本替换编辑区内容。原来的中文操作和预期会保留，保存后才会写入用例。" action="替换脚本" onClose={()=>setConfirm(null)} onConfirm={()=>void apply(confirm)}/>}
 </>
}
