import { ArrowUpRight, Check, CircleX, Copy, FileCode, Play, SquareTerminal } from 'lucide-react'
import { base, site } from './content.js'
import { highlight } from './highlight.js'

// The preview presents Playwright snippets for the two public practice fixtures.
// In the browser we only drive the local practice form or GET the static order.
const examples = [
  {
    id: 'form',
    file: 'form.spec.ts',
    title: '表单预览',
    tutorial: 'browser-form',
    target: 'blog/browser-form/#practice',
    code: [
      "const project = page.getByLabel('项目名称')",
      "const env = page.getByLabel('运行环境')",
      '',
      "await project.fill('Test')",
      "await env.selectOption('预发布')",
      "await page.getByRole('button', { name: '生成预览' }).click()",
      '',
      "await expect(page.getByRole('status'))",
      "  .toHaveText('Test · 预发布')",
    ],
    steps: [
      ['填写项目名称', 'Test', 4],
      ['选择运行环境', '预发布', 5],
      ['点击生成预览', 'click', 6],
      ['校验预览结果', 'Test · 预发布', 9],
    ],
  },
  {
    id: 'api',
    file: 'order.spec.ts',
    title: '订单接口',
    tutorial: 'check-api',
    target: 'order.json',
    code: [
      "const url = '" + new URL('order.json', site).href + "'",
      'const response = await page.request.get(url)',
      'const { code, data } = await response.json()',
      '',
      'expect(response.status()).toBe(200)',
      'expect(code).toBe(0)',
      'expect(data.id).toBe(1001)',
      "expect(data.status).toBe('paid')",
    ],
    steps: [
      ['HTTP 状态码', 200, 5],
      ['业务状态码', 0, 6],
      ['订单编号', 1001, 7],
      ['付款状态', 'paid', 8],
    ],
  },
] as const

export function Practice({ demo = false }: { demo?: boolean }) {
  return (
    <form id={demo ? 'demo-form' : 'practice'} hidden={demo} aria-label="表单练习" autoComplete="off">
      <label>
        项目名称
        <input required maxLength={48} placeholder="Test" name="project" />
      </label>
      <label>
        运行环境
        <select name="environment">
          <option>开发</option>
          <option>预发布</option>
        </select>
      </label>
      <button className="primary" type="submit" disabled>
        生成预览
      </button>
      <output name="preview">填写后点击生成预览</output>
      <noscript>请启用 JavaScript 体验表单练习。</noscript>
    </form>
  )
}

export function Workbench() {
  return (
    <section id="workbench" aria-label="在线测试示例">
      <div className="window-bar">
        <span className="example-label">
          <SquareTerminal size={16} /> Playwright 示例
        </span>
        <button id="run" type="button" hidden>
          <Play size={13} fill="currentColor" />
          <span>运行示例</span>
        </button>
      </div>
      <div className="editor-bar">
        <div role="group" aria-label="选择测试示例" className="files">
          {examples.map(({ file, id, title }, index) => (
            <button type="button" key={id} aria-controls={id} aria-pressed={index === 0} title={title} disabled>
              <span aria-hidden="true">TS</span>
              {file}
            </button>
          ))}
        </div>
        <button className="copy-code" type="button" title="复制脚本" aria-label="复制脚本" hidden>
          <Copy size={15} />
          <Check size={16} />
        </button>
      </div>
      {examples.map(({ id, code, steps, title, target, tutorial }, index) => (
        <div className="case" id={id} aria-label={title} role="group" key={id} hidden={index !== 0}>
          <pre className="editor" aria-label="Playwright 脚本">
            <code>
              {highlight(code.join('\n'), 'js').map((html, line) => (
                <span key={line} className="code-line" dangerouslySetInnerHTML={{ __html: html }} />
              ))}
            </code>
          </pre>
          <div className="trace">
            <div className="trace-title">
              <SquareTerminal size={17} />
              执行结果
              <span className="summary" role="status">
                {steps.length}/{steps.length} 通过
              </span>
            </div>
            <ol>
              {steps.map(([label, value, line]) => (
                <li key={line} data-line={line} data-state="passed">
                  <span className="step-icon">
                    <Check size={12} />
                    <CircleX size={17} />
                  </span>
                  {label}
                  <samp data-expected={JSON.stringify(value)}>{value}</samp>
                </li>
              ))}
            </ol>
            <p className="reason" hidden />
          </div>
          <div className="status-bar">
            <a className="target" href={base + target}>
              <FileCode size={15} />
              <span>{base + target}</span>
            </a>
            <a href={base + 'blog/' + tutorial + '/'}>
              查看教程 <ArrowUpRight size={14} />
            </a>
          </div>
        </div>
      ))}
      <Practice demo />
    </section>
  )
}
