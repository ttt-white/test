import {Box,CircuitBoard,Cloud,ShieldCheck,Waves,type LucideIcon} from 'lucide-react'
import rules from '../e2e/families.json'
import type { Model, Provider } from './mygo'

// Mirrors the vision adapters available via Chat Completions in the pinned SDK.
export const art:Record<string,LucideIcon>={box:Box,waves:Waves,circuit:CircuitBoard,cloud:Cloud,shield:ShieldCheck}
export const iconLabels:Record<string,string>={box:'方块',waves:'波纹',circuit:'芯片',cloud:'云朵',shield:'盾牌'}
export const families=rules.map(rule=>rule.family)
export const protocols=[{value:'openai-chat',label:'OpenAI 兼容'},{value:'openai-responses',label:'OpenAI Responses'}]
export const newProvider:Provider={id:'',name:'',baseURL:'',protocol:'openai-chat',keyName:'',icon:'box',models:[]}
export const deepSeek:Provider={...newProvider,name:'DeepSeek',baseURL:'https://api.deepseek.com',models:[{id:'deepseek-flash',family:'deepseek'}],icon:'waves'}
const matchers=rules.map(rule=>({...rule,regex:new RegExp(rule.pattern,'i')}))
export function family(id:string){return matchers.find(rule=>rule.regex.test(id))?.family??''}
export function parseModels(text:string,items:Model[]):Model[]{
 const ids=[...new Set(text.split(/[,，\n]/).map(item=>item.trim()).filter(Boolean))]
 return ids.map(id=>items.find(item=>item.id===id)??{id,family:family(id)})
}
export function modelIssue(model:Model,protocol:string){
 if(!model.family)return '请为 '+model.id+' 选择模型类型'
 if(protocol==='openai-responses'&&!['gpt-5','gpt-6'].includes(model.family))return model.id+' 的模型类型不支持 Responses，请选择 OpenAI 兼容协议或 gpt-5、gpt-6 类型的模型。'
 return ''
}

export async function readIcon(file:File){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>4*1024*1024)throw new Error('请选择小于 4 MB 的 PNG、JPEG 或 WebP 图片')
 const image=new Image();const url=URL.createObjectURL(file)
 try{
  image.src=url;await image.decode()
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96
  const scale=96/Math.max(image.width,image.height);const w=image.width*scale;const h=image.height*scale
  canvas.getContext('2d')?.drawImage(image,(96-w)/2,(96-h)/2,w,h)
  return canvas.toDataURL('image/png')
 }finally{URL.revokeObjectURL(url)}
}
