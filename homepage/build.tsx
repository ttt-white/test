import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { base, intro, posts, site } from './content.js'
import { Article, Blog, Changelog, Guide, Home, Layout, Missing, Playground } from './pages.js'

const output = 'homepage/dist'
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
copyFileSync('public/mark.svg', join(output, 'mark.svg'))
copyFileSync('output/pdf/Test-使用手册.pdf', join(output, 'Test-guide.pdf'))
copyFileSync(
  fileURLToPath(import.meta.resolve('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2')),
  join(output, 'geist.woff2'),
)
copyFileSync(fileURLToPath(import.meta.resolve('@fontsource-variable/geist/LICENSE')), join(output, 'geist-license.txt'))
for (const file of [
  'site.css',
  'site.js',
  'social.jpg',
  'workbench.js',
  'order.json',
  'workspace-light.webp',
  'workspace-dark.webp',
  'workspace-compact-light.webp',
  'workspace-compact-dark.webp',
  'suite.webp',
  'diagnosis.webp',
]) {
  copyFileSync(join('homepage/assets', file), join(output, file))
}

const urls: string[] = []
const theme = `try{const value=localStorage.getItem('test-theme');if(value==='dark'||value==='light')document.documentElement.dataset.theme=value}catch{}`
const revision = process.env.GITHUB_SHA?.slice(0, 12)
const assetVersion = revision ? '?v=' + revision : ''
function page(path: string, title: string, description: string, children: ReactNode, article = false) {
  const url = new URL(path, site).href
  const notFound = path === '404.html'
  if (!notFound) urls.push(url)
  const html = renderToStaticMarkup(
    <html lang="zh-CN">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        {revision && <meta name="revision" content={revision} />}
        {notFound ? <meta name="robots" content="noindex" /> : <link rel="canonical" href={url} />}
        <meta property="og:site_name" content="Test" />
        <meta property="og:title" content={title} />
        <meta property="og:type" content={article ? 'article' : 'website'} />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={url} />
        <meta property="og:image" content={new URL('social.jpg' + assetVersion, site).href} />
        <meta property="og:image:alt" content="Test 桌面端的用例列表、Playwright 编辑器和运行检查器" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
        <link rel="alternate" type="application/rss+xml" title="Test 官方博客" href={base + 'feed.xml'} />
        <link rel="icon" href={base + 'mark.svg'} type="image/svg+xml" />
        <script dangerouslySetInnerHTML={{ __html: theme }} />
        <link rel="preload" href={base + 'geist.woff2'} as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="stylesheet" href={base + 'site.css' + assetVersion} />
        <script src={base + 'site.js' + assetVersion} defer />
        {path === 'playground/' && <script src={base + 'workbench.js' + assetVersion} defer />}
      </head>
      <body>
        <Layout path={path}>{children}</Layout>
      </body>
    </html>,
  )
  const file = join(output, path, notFound ? '' : 'index.html')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '<!doctype html>\n' + html)
}

page('', 'Test · 桌面自动化测试工作台', intro, <Home />)
page('playground/', '在线练习 · Test', '在浏览器里试跑表单和订单接口示例，逐步查看断言结果。', <Playground />)
page('blog/', '官方博客 · Test', '从表单操作到接口断言，跟着 Test 的实战教程练习自动化测试。', <Blog />)
page('guide/', '使用手册 · Test', '安装和配置 Test，学习编写用例、执行回归测试、诊断失败和备份项目。', <Guide />)
page('changelog/', '更新日志 · Test', '查看 Test 桌面版各版本的新增功能、修复内容和升级说明。', <Changelog />)
page('404.html', '页面未找到 · Test', '返回 Test 官网或浏览博客。', <Missing />)
for (const [index, post] of posts.entries()) {
  const next = posts.length > 1 ? posts[(index + 1) % posts.length] : undefined
  page(post.path, post.title + ' · Test 官方博客', post.description, <Article post={post} next={next} />, true)
}

const xml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n'
const items = posts.map((post) => {
  const link = new URL(post.path, site).href
  return `<item><title>${xml(post.title)}</title><link>${link}</link><guid>${link}</guid>
  <description>${xml(post.description)}</description><category>${xml(post.category)}</category>
  <pubDate>${new Date(post.date).toUTCString()}</pubDate></item>`
})
writeFileSync(
  join(output, 'feed.xml'),
  declaration +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>Test 官方博客</title><link>${site}blog/</link><description>桌面自动化测试实践</description><language>zh-CN</language>
<atom:link href="${site}feed.xml" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel></rss>`,
)
writeFileSync(
  join(output, 'sitemap.xml'),
  declaration +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => '<url><loc>' + xml(url) + '</loc></url>').join('\n')}
</urlset>`,
)
console.log(`已构建 ${urls.length} 个页面和 ${posts.length} 篇文章 · ${site.href}`)
