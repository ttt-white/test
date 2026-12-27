import { credentialStore } from '@/lib/platform'
import { useRef,useState } from 'react'
import { Box, Check,CloudDownload, Eye,EyeOff,ImagePlus,Play,Plus,Trash2,Waves,X } from 'lucide-react'
import { Workbench,type Provider,type Model,type Check as ModelCheck,type Workspace } from '@/mygo'
import { desktop,errorText,previewMessage } from '@/desktop'
import { art,iconLabels,deepSeek,families,modelIssue,parseModels,protocols,readIcon } from '@/models'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from './ui/dialog'
import { Field,FieldGroup,FieldLabel,FieldTitle } from './ui/field'
import { Input } from './ui/input'
import { Spinner } from './ui/spinner'
import { Confirm,IconButton,Message,Picker,Segment } from './shared'
import { Checks,ProviderIcon } from './model-parts'

interface Props{
 initial:Provider; refresh:()=>Promise<Workspace>;switchTo:(id:string)=>void;notify:(message:string)=>void;select:(ref:string)=>Promise<void>;selected:string;lock:(v:boolean)=>void
}
const choices=families.map(value=>({label:value,value}))
export function ProviderForm({initial,refresh,switchTo,notify,select,selected,lock}:Props){
 const [provider,setProvider]=useState(initial)
 const [key,setKey]=useState('')
 const [show,setShow]=useState(false)
 const [input,setInput]=useState('')
 const [trial,setTrial]=useState('')
 const [ids,setIds]=useState<string[]>([])
 const [catalog,setCatalog]=useState<string[]>([])
 const [filter,setFilter]=useState('')
 const [picked,setPicked]=useState<string[]>([])
 const [error,setError]=useState('')
 const [pending,setPending]=useState('')
 const [protocolChecks,setProtocolChecks]=useState<ModelCheck[]>([])
 const [checks,setChecks]=useState<Map<string,ModelCheck[]>>(new Map())
 const [remove,setRemove]=useState(false)
 const file=useRef<HTMLInputElement>(null)
 const busy=Boolean(pending)
 const changed=Boolean(key||input.trim()||JSON.stringify(provider)!==JSON.stringify(initial))
 const models=provider.models
 const savedKey=Boolean(provider.id&&initial.baseURL===provider.baseURL)
 const isResponse=provider.protocol==='openai-responses'
 function resetResults(){setProtocolChecks([]);setChecks(new Map());setError('')}
 function change(values:Partial<Provider>){
  setProvider(p=>({...p,...values}));if('baseURL' in values||'protocol' in values)resetResults()
 }
 async function perform(name:string,job:()=>Promise<void>){
  if(!desktop){setError(previewMessage);return}
  if(busy)return
  setError('');setPending(name);lock(true)
  try{await job()}catch(e){setError(errorText(e))}finally{lock(false);setPending('')}
 }
 function add(text:string){
  const items=parseModels(text,models).filter(m=>!models.some(old=>old.id===m.id))
  const next=[...models,...items]
  setIds(old=>[...old,...items.map(m=>m.id)])
  change({models:next});setInput('');return next
 }
 function removeModel(id:string){
  change({models:models.filter(item=>item.id!==id)})
  setIds(old=>old.filter(v=>v!==id));setChecks(prev=>{const next=new Map(prev);next.delete(id);return next})
 }
 async function save(){
  const data={...provider,models:input.trim()?add(input):models}
  if(!data.name.trim()||!data.baseURL.trim()||!data.models.length)throw new Error('请填写名称、Base URL 并添加至少一个模型')
  for(const m of data.models){const issue=modelIssue(m,data.protocol);if(issue)throw new Error(issue)}
  const result=await Workbench.saveProvider(data,key);setKey('');setShow(false)
  await refresh();switchTo(result.id);notify('供应商已保存')
 }
 async function detect(){
  setProtocolChecks([])
  let modelID=trial.trim()||models[0]?.id||parseModels(input,[])[0]?.id
  if(!modelID){const names=await Workbench.fetchModels(provider,key);modelID=names[0]}
  if(!modelID)throw new Error('请填写用于检测的模型 ID')
  setTrial(modelID)
  const result=await Workbench.detectProtocol(provider,key,modelID);setProtocolChecks(result)
 }
 async function testModels(items:Model[]){
  if(!items.length)throw new Error('请勾选要测试的模型')
  for (const [i,model] of items.entries()){
   setPending(`测试 ${i+1}/${items.length} · ${model.id}`)
   const issue=modelIssue(model,provider.protocol)
   let result:ModelCheck[]
   try{
    if(issue)throw new Error(issue)
    result=await Workbench.checkModel(provider,key,model)
   }catch(e){result=[{name:'text',passed:false,duration:0,message:errorText(e)}]}
   setChecks(old=>new Map(old).set(model.id,result))
  }
 }
 async function fetchList(){const names=await Workbench.fetchModels(provider,key);setCatalog(names);setPicked([]);setFilter('')}
 async function deleteProvider(){await Workbench.deleteProvider(provider.id);await refresh();switchTo('env');notify('供应商和密钥已删除')}
 return <section className="surface provider-form">
  <div className="panel-heading"><h2><Box/>{initial.id?'编辑供应商':'自定义供应商'}</h2>
   {!initial.id?<Button variant="outline" size="sm" disabled={busy} onClick={()=>{setProvider(deepSeek);setInput('');setTrial('');setKey('');setIds(['deepseek-flash']);resetResults()}}><Waves data-icon="inline-start"/>DeepSeek 预设</Button>:<IconButton icon={Trash2} label="删除供应商" disabled={busy} onClick={()=>setRemove(true)}/>}
  </div>
  <fieldset disabled={busy} className="provider-fields">
   <FieldGroup>
    <Field orientation="horizontal"><FieldLabel htmlFor="provider-name">名称</FieldLabel><Input id="provider-name" placeholder="例如 My Relay" value={provider.name} onChange={e=>change({name:e.target.value})}/></Field>
    <Field orientation="horizontal"><FieldLabel htmlFor="provider-base">Base URL</FieldLabel><div className="provider-inputs">
     <Segment label="接口协议" options={protocols} value={provider.protocol} onChange={protocol=>change({protocol})} disabled={busy}/>
     <Input id="provider-base" type="url" placeholder="https://.../v1" spellCheck={false} value={provider.baseURL} onChange={e=>change({baseURL:e.target.value})}/>
     <div className="inline-group"><Button variant="outline" onClick={()=>void perform('检测协议',detect)}>检测协议</Button><Input aria-label="试用的模型" placeholder="试用的模型，留空则选取第一个" value={trial} onChange={e=>{setTrial(e.target.value);setProtocolChecks([])}}/></div>
     {protocolChecks.length>0&&<Checks results={protocolChecks}/>}
     {isResponse&&<small>Responses 适用于已支持该协议的 gpt-5 和 gpt-6 模型。</small>}
    </div></Field>
    <Field orientation="horizontal"><FieldLabel htmlFor="provider-key">API 密钥</FieldLabel><div className="provider-inputs">
     <div className="inline-group"><Input id="provider-key" autoComplete="off" disabled={!desktop} spellCheck={false} type={show?'text':'password'} placeholder={savedKey?'已保存，留空保留原密钥':'粘贴 API 密钥'} value={key} onChange={e=>{resetResults();setKey(e.target.value)}}/>
      <Button variant="ghost" size="sm" onClick={()=>setShow(v=>!v)}>{show?<EyeOff data-icon="inline-start"/>:<Eye data-icon="inline-start"/>}{show?'隐藏':'显示'}</Button></div>
      <Input aria-label="密钥名称" value={provider.keyName} placeholder="密钥名称（可选），例如团队" onChange={e=>change({keyName:e.target.value})}/>
      {provider.id&&!savedKey&&<small>接口地址已更改，请重新输入对应密钥。</small>}
    </div></Field>
    <Field orientation="horizontal"><FieldTitle>图标</FieldTitle><div className="inline-group icons-choice"><ProviderIcon icon={provider.icon}/>
     <Button variant="outline" size="sm" onClick={()=>file.current?.click()}><ImagePlus data-icon="inline-start"/>选择图片</Button>
     <input type="file" hidden accept="image/png,image/jpeg,image/webp" ref={file} onChange={e=>{const img=e.target.files?.[0];if(img)void readIcon(img).then(icon=>change({icon})).catch(e=>setError(errorText(e)));e.target.value=''}}/>
     <Segment label="内置图标" options={Object.entries(art).map(([value,icon])=>({value,label:iconLabels[value]??value,icon,iconOnly:true}))} value={provider.icon} onChange={icon=>change({icon})} disabled={busy}/>
    </div></Field>
    <Field orientation="horizontal"><FieldLabel htmlFor="model-id">模型</FieldLabel><div className="provider-inputs">
     <div className="inline-group model-input"><Input id="model-id" placeholder="输入模型 ID，多个用逗号分隔" value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();add(input)}}}/>
      <Button variant="outline" onClick={()=>add(input)} disabled={!input.trim()}><Plus data-icon="inline-start"/>添加</Button>
      <Button variant="outline" onClick={()=>void perform('获取模型',fetchList)}><CloudDownload data-icon="inline-start"/>获取模型</Button></div>
     {models.length>0&&<div className="model-table">
      {models.map(m=><div className="model-row" key={m.id}>
       <div className="model-line"><Checkbox aria-label={`测试时选中 ${m.id}`} disabled={busy} checked={ids.includes(m.id)} onCheckedChange={on=>setIds(old=>on?[...old,m.id]:old.filter(id=>id!==m.id))}/>
       <strong title={m.id}>{m.id}</strong>
       <Picker label={`${m.id} 模型类型`} placeholder="选择类型" value={m.family} disabled={busy} onChange={family=>{change({models:models.map(item=>item===m?{...m,family}:item)});setChecks(old=>{const next=new Map(old);next.delete(m.id);return next})}} options={isResponse?choices.filter(o=>o.value.startsWith('gpt-')):choices}/>
       <Button size="sm" variant="ghost" onClick={()=>void perform('测试模型',()=>testModels([m]))}>测试</Button>
       {provider.id&&<Button size="sm" variant="ghost" disabled={changed||selected===provider.id+':'+m.id} onClick={()=>void select(provider.id+':'+m.id)}>{selected===provider.id+':'+m.id?'使用中':'使用'}</Button>}
       <IconButton label={`移除 ${m.id}`} icon={X} onClick={()=>removeModel(m.id)}/></div>
       {modelIssue(m,provider.protocol)&&<small className="failure-text">{modelIssue(m,provider.protocol)}</small>}
       {checks.has(m.id)&&<Checks results={checks.get(m.id)??[]}/>}
      </div>)}
     </div>}
     <div className="model-test-bar"><small>检测协议和测试模型会发起真实请求，可能产生费用。</small>
     <Button variant="outline" size="sm" disabled={!ids.length&&!input.trim()} onClick={()=>void perform('测试模型',()=>{const all=input.trim()?add(input):models;return testModels(all.filter(m=>ids.includes(m.id)||!models.includes(m)))})}><Play data-icon="inline-start"/>测试模型{ids.length>0?` (${ids.length})`:''}</Button></div>
    </div></Field>
   </FieldGroup>
  </fieldset>
  {error&&<div className="form-notice"><Message onClose={()=>setError('')}>{error}</Message></div>}
  <div className="form-foot">{busy&&<span><Spinner/>{pending}</span>}<Button variant="outline" disabled={busy} onClick={()=>switchTo('env')}>取消</Button><Button disabled={busy||!desktop} onClick={()=>void perform('保存',save)}><Check data-icon="inline-start"/>保存供应商</Button></div>
  {remove&&<Confirm title="删除此供应商？" description={`此供应商的全部模型及本机${credentialStore}中的密钥将被删除。`} onClose={()=>setRemove(false)} onConfirm={()=>void perform('删除',deleteProvider)}/>}
  <Dialog open={catalog.length>0} onOpenChange={open=>{if(!open)setCatalog([])}}><DialogContent><DialogHeader><DialogTitle>选择模型</DialogTitle><DialogDescription>共获取 {catalog.length} 个模型。添加后可调整模型类型。</DialogDescription></DialogHeader>
   <Input aria-label="搜索模型" value={filter} placeholder="搜索模型 ID" onChange={e=>setFilter(e.target.value)}/>
   <div className="catalog">{catalog.filter(id=>id.toLowerCase().includes(filter.toLowerCase())).map(id=>{const exists=models.some(m=>m.id===id);return <label key={id}><Checkbox checked={exists||picked.includes(id)} disabled={exists} onCheckedChange={on=>setPicked(prev=>on?[...prev,id]:prev.filter(v=>v!==id))}/>{id}</label>})}</div>
   <DialogFooter><Button variant="outline" onClick={()=>setCatalog([])}>取消</Button><Button disabled={!picked.length} onClick={()=>{add(picked.join(','));setCatalog([])}}>添加所选 ({picked.length})</Button></DialogFooter>
  </DialogContent></Dialog>
 </section>
}
