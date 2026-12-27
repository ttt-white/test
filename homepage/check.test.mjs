import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const { homepage, version } = JSON.parse(readFileSync('package.json', 'utf8'))
const site = new URL(homepage)
const root = 'homepage/dist'
const read = (name) => readFileSync(join(root, name), 'utf8')
const files = readdirSync(root, { recursive: true }).map((name) => name.replaceAll('\\', '/'))
const pages = files.filter((name) => name.endsWith('.html'))
const posts = readdirSync('homepage/posts').filter((name) => name.endsWith('.md'))

// Check rendered links, including relative URLs inside Markdown and chapter references in the desktop manual.
test('所有页面、资源和章节都能在项目子路径下访问', () => {
  const anchors = new Map(
    pages.map((name) => {
      const html = read(name)
      assert.equal(html.match(/<h1\b/g)?.length, 1, name)
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
      assert.equal(new Set(ids).size, ids.length, name + ' 有重复的 id')
      return [name, new Set(ids)]
    }),
  )
  for (const name of pages) {
    const current = new URL(name.replace(/index\.html$/, ''), site)
    for (const [, href] of read(name).matchAll(/\s(?:href|src|srcset)="([^"]*)"/gi)) {
      const label = name + ' → ' + href
      assert(href, label)
      const target = new URL(href, current)
      if (target.origin !== site.origin) continue
      assert(target.pathname.startsWith(site.pathname), label)
      let file = decodeURIComponent(target.pathname.slice(site.pathname.length))
      if (target.pathname.endsWith('/')) file += 'index.html'
      assert(files.includes(file) && statSync(join(root, file)).isFile(), label)
      if (target.hash) assert(anchors.get(file)?.has(decodeURIComponent(target.hash.slice(1))), label)
    }
  }
})

test('官网使用桌面端图标、工作区截图和同一版本的下载与日志', () => {
  const home = read('index.html')
  assert.deepEqual(read('mark.svg'), readFileSync('public/mark.svg', 'utf8'))
  assert(home.includes('<img src="' + site.pathname + 'mark.svg"'))
  assert(home.includes('href="' + site.pathname + 'changelog/#v' + version + '"'))
  assert(home.includes('href="https://github.com/ttt-white/test/releases/tag/v' + version + '"'))
  assert(read('changelog/index.html').includes('id="v' + version + '"'))
  for (const name of [
    'workspace-light',
    'workspace-dark',
    'workspace-compact-light',
    'workspace-compact-dark',
    'suite',
    'diagnosis',
  ]) {
    const file = name + '.webp'
    assert(home.includes(site.pathname + file), file)
    assert.deepEqual(readFileSync(join(root, file)), readFileSync(join('homepage/assets', file)))
  }
  assert(!home.includes('id="workbench"'))
  assert(!home.includes('workbench.js'))
  const practice = read('playground/index.html')
  assert(practice.includes('id="workbench"') && practice.includes('workbench.js'))
  assert(home.includes('href="' + site.pathname + 'playground/"'))
})

test('文章均有独立地址、目录入口和 RSS 条目', () => {
  const index = read('blog/index.html')
  const feed = read('feed.xml')
  const sitemap = read('sitemap.xml')
  assert.equal(feed.match(/<item>/g)?.length, posts.length)
  assert.equal(sitemap.match(/<url>/g)?.length, pages.length - 1)
  assert(!sitemap.includes('404.html'))
  for (const file of posts) {
    const url = new URL('blog/' + file.slice(0, -3) + '/', site)
    assert(index.includes('href="' + url.pathname + '"'), file)
    assert(feed.includes('<link>' + url.href + '</link>'), file)
    assert(sitemap.includes('<loc>' + url.href + '</loc>'), file)
  }
})

test('在线手册、PDF 和文章示例与源文件一致', () => {
  const guide = read('guide/index.html')
  const offline = readFileSync('public/user-guide.html', 'utf8')
  assert.equal(guide.match(/<section id=/g)?.length, offline.match(/<section id=/g)?.length)
  assert.deepEqual(readFileSync(join(root, 'Test-guide.pdf')), readFileSync('output/pdf/Test-使用手册.pdf'))
  assert(read('blog/browser-form/index.html').includes('id="practice"'))
  assert.deepEqual(JSON.parse(read('order.json')), { code: 0, data: { id: 1001, status: 'paid' } })
})

test('代码高亮保留文章代码原文，所有页面的分享图均可访问', () => {
  const article = read('blog/browser-form/index.html')
  const snippet = article.match(/<code class="language-js">([\s\S]*?)<\/code>/)?.[1]
  assert(snippet?.includes('tok-keyword'))
  const source = readFileSync('homepage/posts/browser-form.md', 'utf8').replaceAll('\r\n', '\n')
  assert(source.includes(snippet.replace(/<[^>]+>/g, '')))
  for (const page of pages) {
    const cover = new URL(read(page).match(/property="og:image" content="([^"]+)"/)?.[1])
    assert(cover.href.startsWith(site.href))
    assert(files.includes(cover.pathname.slice(site.pathname.length)))
  }
})
