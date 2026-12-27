import { JSON_SCHEMA, load } from 'js-yaml'
import { micromark } from 'micromark'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { highlightBlocks } from './highlight.js'

export const read = (file: string) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
const project = JSON.parse(read('package.json'))
export const site = new URL(project.homepage)
export const version: string = project.version
export const base = site.pathname
export const repository = 'https://github.com/ttt-white/test'
export const downloads = repository + '/releases/tag/v' + version
export const intro =
  'Test 是一款适用于 macOS 和 Windows 的桌面自动化测试工作台。用中文步骤、Playwright 脚本或 YAML 测试网页，调试 HTTP 接口，回放失败现场。'

function post(file: string) {
  const slug = file.slice(0, -3)
  assert(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug), file)
  const source = read('homepage/posts/' + file)
  const match = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(source)
  assert(match, file + ' 缺少文章信息')
  const meta = load(match[1], { schema: JSON_SCHEMA }) as Record<string, string>
  for (const key of ['title', 'description', 'category', 'date']) {
    assert(typeof meta?.[key] === 'string' && meta[key].trim(), file + ' 缺少 ' + key)
  }
  const { title, description, category, date } = meta
  assert(new Date(date).toISOString().slice(0, 10) === date, file + ' 日期无效')
  const sections: string[] = []
  const blocks = match[2]
    .trim()
    .split(/^<!-- practice -->$/m)
    .map((text) => {
      const html = micromark(text.trim()).replace(/<h2>(.*?)<\/h2>/g, (_, heading: string) => {
        sections.push(heading.replace(/<[^>]+>/g, ''))
        return `<h2 id="part-${sections.length}">${heading}</h2>`
      })
      assert(html && !html.includes('<h1>'), file + ' 正文请从二级标题开始')
      return highlightBlocks(html)
    })
  assert(blocks.length <= 2, file + ' 练习区只能出现一次')
  return { slug, path: 'blog/' + slug + '/', title, description, category, date, blocks, sections }
}

export const posts = readdirSync('homepage/posts')
  .filter((file) => file.endsWith('.md'))
  .map(post)
  .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))
export type Post = (typeof posts)[number]

// Keep the desktop manual as the single source for both the PDF and online chapters.
const guide = read('public/user-guide.html')
export const contents = guide.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)?.[1].replaceAll(/<small>.*?<\/small>/g, '')
const body = guide.match(/<main>([\s\S]*?)<\/main>/)?.[1]
assert(contents && body, '未找到使用手册目录或章节')
export const chapters = highlightBlocks(body)
export const chapterLinks = Array.from(contents.matchAll(/<a href="(#.+?)"><b>.*?<\/b>(.*?)<\/a>/g), ([, href, title]) => ({
  href,
  title,
}))

const published = read('CHANGELOG.md')
  .split(/^## /m)
  .filter((part, index) => index && !part.startsWith('[未发布]'))
assert(published[0]?.startsWith('[' + version + '] - '), '请将更新日志首项与 package.json 版本同步')
export const changes = micromark(published.map((part) => '## ' + part).join('')).replace(
  /<h2>\[([\d.]+)\] - ([\d-]+)<\/h2>/g,
  '<h2 id="v$1">v$1 <time datetime="$2">$2</time></h2>',
)
