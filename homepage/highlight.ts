import { javascriptLanguage } from '@codemirror/lang-javascript'
import { jsonLanguage } from '@codemirror/lang-json'
import { yamlLanguage } from '@codemirror/lang-yaml'
import { classHighlighter, highlightCode } from '@lezer/highlight'

const languages = new Map([
  ['js', javascriptLanguage],
  ['json', jsonLanguage],
  ['yaml', yamlLanguage],
])

// Emit the editor's syntax classes at build time. No parser is sent to readers.
export function highlight(code: string, language: string) {
  const lines = ['']
  const parser = languages.get(language)?.parser
  if (!parser) throw new Error('未知的代码语言 ' + language)
  highlightCode(
    code,
    parser.parse(code),
    classHighlighter,
    (value, classes) => {
      const safe = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      lines[lines.length - 1] += classes ? '<span class="' + classes + '">' + safe + '</span>' : safe
    },
    () => lines.push(''),
  )
  return lines
}

function manualLanguage(text: string) {
  if (text.startsWith('await ')) return 'js'
  if (text.startsWith('[') || text.startsWith('{')) return 'json'
  if (text.startsWith('web:')) return 'yaml'
  return 'text'
}

// Both the offline manual and micromark supply already escaped HTML.
export function highlightBlocks(html: string) {
  return html.replace(
    /<pre>(?:<code(?: class="language-([\w-]+)")?>)?([^<]*)(?:<\/code>)?<\/pre>/g,
    (block, explicit, text: string) => {
      const language = explicit ?? manualLanguage(text)
      if (!languages.has(language)) return block
      const code = text
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'")
        .replaceAll('&amp;', '&')
      return '<pre><code class="language-' + language + '">' + highlight(code, language).join('\n') + '</code></pre>'
    },
  )
}
