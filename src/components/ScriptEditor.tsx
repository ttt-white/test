import {useEffect,useLayoutEffect,useRef} from 'react'
import {EditorView, keymap, lineNumbers, highlightActiveLine,placeholder,drawSelection} from '@codemirror/view'
import {defaultKeymap, history, historyKeymap} from '@codemirror/commands'
import {javascript} from '@codemirror/lang-javascript'
import {yaml} from '@codemirror/lang-yaml'
import {bracketMatching,indentOnInput,syntaxHighlighting,HighlightStyle} from '@codemirror/language'
import {tags} from '@lezer/highlight'

const highlight=HighlightStyle.define([
 {tag:[tags.keyword,tags.operatorKeyword,tags.modifier],color:'var(--ink)'},
 {tag:[tags.string,tags.regexp],color:'var(--pass)'},
 {tag:[tags.propertyName,tags.function(tags.variableName)],color:'var(--sky)'},
 {tag:tags.comment,color:'var(--muted-foreground)',fontStyle:'italic'},
 {tag:[tags.number,tags.bool],color:'var(--pink)'},
])
export default function ScriptEditor({value,onChange,readOnly=false,isYaml=false}:{value:string;onChange?:(script:string)=>void;readOnly?:boolean;isYaml?:boolean}){
 const root=useRef<HTMLDivElement>(null)
 const view=useRef<EditorView|null>(null)
 const update=useRef(onChange)
 const initial=useRef(value)
 useLayoutEffect(()=>{ update.current=onChange },[onChange])
 useEffect(()=>{
  if(!root.current)return
  const editor=new EditorView({doc:initial.current,parent:root.current,extensions:[
   lineNumbers(),isYaml?yaml():javascript({typescript:true}),syntaxHighlighting(highlight),bracketMatching(),indentOnInput(),history(),
   drawSelection(),highlightActiveLine(),EditorView.lineWrapping,EditorView.editable.of(!readOnly),
   EditorView.contentAttributes.of({'aria-label':readOnly?'生成的脚本':isYaml?'YAML 脚本':'Playwright 脚本',spellcheck:'false',tabindex:'0'}),
   placeholder(isYaml?'请粘贴 Midscene YAML，或点击导入':"例如 await page.getByRole('button', { name: '提交' }).click()"),
   keymap.of(readOnly?[]:[...defaultKeymap,...historyKeymap]),
   EditorView.updateListener.of(event=>{if(event.docChanged)update.current?.(event.state.doc.toString())})
  ]})
  view.current=editor
  return()=>{editor.destroy();view.current=null}
 },[readOnly,isYaml])
 useLayoutEffect(()=>{
  const editor=view.current
  if(editor&&editor.state.doc.toString()!==value)editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:value}})
 },[value])
 return <div className="script-editor" ref={root}/>
}
