import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { yaml } from '@codemirror/lang-yaml'
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useEffect, useLayoutEffect, useRef } from 'react'

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--ink)' },
  { tag: [tags.string, tags.regexp], color: 'var(--pass)' },
  { tag: [tags.propertyName, tags.function(tags.variableName)], color: 'var(--sky)' },
  { tag: tags.comment, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool], color: 'var(--pink)' },
])
export default function ScriptEditor({
  value,
  onChange,
  readOnly = false,
  isYaml = false,
  jsonLabel = '',
  ego = false,
}: {
  value: string
  onChange?: (script: string) => void
  readOnly?: boolean
  isYaml?: boolean
  jsonLabel?: string
  ego?: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const update = useRef(onChange)
  const currentValue = useRef(value)
  useLayoutEffect(() => {
    update.current = onChange
  }, [onChange])
  useEffect(() => {
    if (!root.current) return
    const editor = new EditorView({
      doc: currentValue.current,
      parent: root.current,
      extensions: [
        lineNumbers(),
        jsonLabel ? json() : isYaml ? yaml() : javascript({ typescript: true }),
        syntaxHighlighting(highlight),
        bracketMatching(),
        indentOnInput(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({
          'aria-label': jsonLabel || (readOnly ? '生成的脚本' : isYaml ? 'YAML 脚本' : ego ? 'ego lite 脚本' : 'Playwright 脚本'),
          spellcheck: 'false',
          tabindex: '0',
        }),
        placeholder(
          jsonLabel
            ? '请填写或粘贴 JSON'
            : isYaml
              ? '请粘贴 Midscene YAML，或点击导入'
              : ego
                ? '例如 await page.click(\'role:button[name="提交"]\')'
                : "例如 await page.getByRole('button', { name: '提交' }).click()",
        ),
        keymap.of(readOnly ? [] : [...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((event) => {
          if (event.docChanged) update.current?.(event.state.doc.toString())
        }),
      ],
    })
    view.current = editor
    return () => {
      editor.destroy()
      view.current = null
    }
  }, [readOnly, isYaml, ego, jsonLabel])
  useLayoutEffect(() => {
    currentValue.current = value
    const editor = view.current
    if (editor && editor.state.doc.toString() !== value)
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } })
  }, [value])
  return <div className="script-editor" ref={root} />
}
