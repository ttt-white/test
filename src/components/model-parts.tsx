import {Box} from 'lucide-react'
import {art} from '@/models'
import type {Check as ModelCheck} from '@/mygo'
import {Status} from './shared'
export function ProviderIcon({icon}:{icon:string}){
 const Icon=art[icon]??Box
 return <span className="provider-icon">{icon.startsWith('data:image/png;base64,')?<img src={icon} alt=""/>:<Icon/>}</span>
}
const checkNames:Record<string,string>={text:'接口连通',vision:'视觉理解',aiLocate:'元素定位','openai-chat':'OpenAI 兼容','openai-responses':'Responses'}
export function Checks({results}:{results:ModelCheck[]}){
 return <div className="checks" aria-live="polite">{results.map(c=><div key={c.name}><span className={c.passed?'pass-text':'failure-text'}><Status status={c.passed?'passed':'failed'} compact/>{checkNames[c.name]??c.name}</span><small>{c.passed?'通过':c.message||'失败'} · {c.duration} ms</small></div>)}</div>
}
