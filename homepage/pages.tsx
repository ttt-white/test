import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Braces,
  Bug,
  ChevronRight,
  CodeXml,
  CornerDownLeft,
  Download,
  Expand,
  FileText,
  Layers,
  Moon,
  Rss,
  Search,
  Sun,
  Tag,
  X,
} from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { base, changes, chapterLinks, chapters, contents, downloads, posts, repository, version, type Post } from './content.js'
import { Practice, Workbench } from './workbench.js'

const navigation = [
  ['', '首页'],
  ['playground/', '在线练习'],
  ['blog/', '博客'],
  ['guide/', '使用手册'],
  ['changelog/', '更新日志'],
]

function Brand() {
  return (
    <a className="brand" href={base} aria-label="Test 首页">
      <img src={base + 'mark.svg'} width="32" height="32" alt="" />
      Test
    </a>
  )
}

function SiteSearch() {
  return (
    <>
      <button
        id="open-search"
        type="button"
        hidden
        aria-haspopup="dialog"
        aria-controls="search"
        aria-label="搜索全站"
        aria-keyshortcuts="Meta+k Control+k"
      >
        <Search size={16} />
        <span>搜索全站</span>
        <kbd aria-hidden="true" data-key="⌘ K" />
      </button>
      <dialog id="search" aria-labelledby="search-title">
        <h2 className="visually-hidden" id="search-title">
          搜索全站
        </h2>
        <div className="search-box">
          <Search size={19} />
          <input aria-label="搜索文章和手册" placeholder="搜索文章和手册…" autoComplete="off" type="search" />
          <button type="button" aria-label="关闭搜索">
            <X size={18} />
          </button>
        </div>
        <div className="hits">
          <template>
            {navigation.map(([url, label]) => (
              <a key={url} href={base + url}>
                <ChevronRight size={15} />
                {label}
                <span>导航</span>
              </a>
            ))}
            {posts.map((post) => (
              <a key={post.slug} href={base + post.path} data-hint={post.description}>
                <FileText size={15} />
                {post.title}
                <span>{post.category}</span>
              </a>
            ))}
            {chapterLinks.map(({ href, title }) => (
              <a key={href} href={base + 'guide/' + href}>
                <BookOpen size={15} />
                {title}
                <span>使用手册</span>
              </a>
            ))}
          </template>
          <p hidden>没有匹配的内容，试试「表单」或「接口」。</p>
        </div>
        <div className="search-keys">
          <kbd>↑</kbd>
          <kbd>↓</kbd>选择 <CornerDownLeft size={13} /> 打开 <kbd>Esc</kbd>关闭
        </div>
      </dialog>
    </>
  )
}

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">
        跳到正文
      </a>
      <header className="masthead" id="top">
        <div className="bar container">
          <Brand />
          <nav aria-label="主导航">
            {navigation.map(([url, label]) => (
              <a
                key={url}
                href={base + url}
                aria-current={path === url ? 'page' : url && path.startsWith(url) ? 'location' : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
          <div className="utilities">
            <SiteSearch />
            <a className="github" href={repository}>
              GitHub <ArrowUpRight size={15} />
            </a>
            <button type="button" id="theme" hidden aria-label="切换深浅主题" title="切换深浅主题">
              <Sun size={18} />
              <Moon size={18} />
            </button>
            {path && (
              <a className="download" href={downloads}>
                <Download size={15} /> 下载 Test
              </a>
            )}
          </div>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer>
        <div className="footer-links container">
          <Brand />
          <a href={base + 'guide/'}>使用手册</a>
          <a href={repository + '/releases'}>历史版本</a>
          <a href={repository + '/issues'}>反馈问题</a>
          <a href={base + 'feed.xml'}>
            <Rss size={14} /> RSS
          </a>
        </div>
      </footer>
    </>
  )
}

function PostInfo({ post }: { post: Post }) {
  const Icon = { 网页测试: CodeXml, 接口测试: Braces, 失败诊断: Bug, 回归实践: Layers }[post.category] ?? FileText
  return (
    <div className="byline">
      <time dateTime={post.date}>{post.date.replaceAll('-', '.')}</time>
      <span>
        <Icon size={15} />
        {post.category}
      </span>
    </div>
  )
}

function Articles({ list, heading: Heading }: { list: Post[]; heading: 'h2' | 'h3' }) {
  return (
    <div className="posts">
      {list.map((post) => (
        <article key={post.slug} data-category={post.category}>
          <a href={base + post.path}>
            <PostInfo post={post} />
            <div className="post-body">
              <Heading>{post.title}</Heading>
              {Heading === 'h2' && <p>{post.description}</p>}
            </div>
            <ArrowUpRight size={18} />
          </a>
        </article>
      ))}
    </div>
  )
}

function Screenshot({ title, file, children }: { title: string; file: string; children: ReactNode }) {
  return (
    <a className="screenshot" href={base + file} data-shot={title} aria-label={'放大查看' + title + '截图'}>
      {children}
      <span aria-hidden="true">
        <Expand size={16} />
      </span>
    </a>
  )
}

function Workspace() {
  const compact = '(max-width: 760px)'
  const dark = '(prefers-color-scheme: dark)'
  return (
    <figure className="workspace">
      <Screenshot title="端到端测试" file="workspace-light.webp">
        <picture>
          <source
            media={compact + ' and ' + dark}
            data-dark={compact}
            srcSet={base + 'workspace-compact-dark.webp'}
            width="768"
            height="820"
          />
          <source media={compact} srcSet={base + 'workspace-compact-light.webp'} width="768" height="820" />
          <source media={dark} data-dark="all" srcSet={base + 'workspace-dark.webp'} />
          <img
            src={base + 'workspace-light.webp'}
            width="1440"
            height="820"
            fetchPriority="high"
            alt="Test 端到端测试工作区，选中登录验证用例，在 Playwright 编辑器下方查看执行步骤和失败记录"
          />
        </picture>
      </Screenshot>
      <figcaption>
        端到端测试 <span>/</span> 登录验证 <span>/</span> 第 2 步收到 HTTP 403
      </figcaption>
    </figure>
  )
}

const details = [
  {
    title: '测试套件',
    icon: Layers,
    file: 'suite.webp',
    chapter: 'suite',
    alt: '新建测试套件，按登录验证、创建订单的顺序运行两条用例',
    heading: '把常跑的用例编成一组',
    copy: '把登录验证和创建订单加入同一个套件。排好执行顺序，选好环境，下次回归直接运行整组用例。',
  },
  {
    title: '失败诊断',
    icon: Bug,
    file: 'diagnosis.webp',
    chapter: 'diagnose',
    alt: '失败诊断将本次回归与基准批次对比，标记新增失败和恢复通过的用例',
    heading: '找出这次回归新增的失败',
    copy: '对比上一次运行，筛出新增失败。点进出错的步骤，核对请求、截图和录屏，修复后只重跑失败项。',
  },
]

export function Home() {
  return (
    <>
      <div className="hero">
        <div className="intro container">
          <a className="release" href={base + 'changelog/#v' + version}>
            <Tag size={14} />
            <span>v{version}</span> 更新日志 <ChevronRight size={14} />
          </a>
          <h1>
            本地优先的
            <wbr />
            <span>自动化测试工作台</span>
          </h1>
          <p className="lede">
            用中文步骤、Playwright 或 YAML 测试网页，
            <br className="narrow" />
            调试 HTTP 接口，回放失败现场。
          </p>
          <div className="actions">
            <a className="primary" href={downloads}>
              <Download size={17} /> 下载 Test
            </a>
            <a className="secondary" href={base + 'guide/#setup'}>
              快速上手 <ArrowRight size={17} />
            </a>
          </div>
          <p className="platforms">
            macOS <span>·</span> Windows 10 / 11 x64
          </p>
          <Workspace />
        </div>
      </div>
      <section className="features container" aria-label="回归测试流程">
        {details.map(({ title, icon: Icon, file, chapter, alt, heading, copy }) => (
          <div className="feature" key={chapter}>
            <a className="text-link" href={base + 'guide/#' + chapter}>
              <Icon size={16} />
              {title}
              <ArrowUpRight size={15} />
            </a>
            <h2>{heading}</h2>
            <p>{copy}</p>
            <Screenshot title={title} file={file}>
              <img src={base + file} loading="lazy" width="1280" height="800" alt={alt} />
            </Screenshot>
          </div>
        ))}
      </section>
      <dialog id="viewer" aria-labelledby="viewer-title">
        <form method="dialog">
          <strong id="viewer-title" />
          <a target="_blank" rel="noopener">
            打开原图 <ArrowUpRight size={14} />
          </a>
          <button type="submit" aria-label="关闭截图">
            <X size={19} />
          </button>
        </form>
        <img alt="" />
      </dialog>
      <section className="latest container" aria-labelledby="recent">
        <div className="section-title">
          <h2 id="recent">最新文章</h2>
          <a className="text-link" href={base + 'blog/'}>
            全部文章 <ArrowRight size={16} />
          </a>
        </div>
        <Articles list={posts.slice(0, 3)} heading="h3" />
      </section>
    </>
  )
}

export function Playground() {
  return (
    <div className="index container">
      <div className="section-title">
        <h1>在线练习</h1>
      </div>
      <p className="lede">
        选择表单或订单接口，点击「运行示例」逐步查看断言结果。练习在浏览器内完成，复制脚本后可在 Test 桌面端运行。
      </p>
      <Workbench />
    </div>
  )
}

export function Blog() {
  return (
    <div className="index container">
      <div className="section-title">
        <h1>官方博客</h1>
        <a className="text-link" href={base + 'feed.xml'}>
          <Rss size={16} /> 订阅 RSS
        </a>
      </div>
      <p className="lede">从第一条 Playwright 脚本到接口回归，记录自动化测试中的具体问题和解法。</p>
      <div className="filter" hidden>
        <div role="group" aria-label="文章分类">
          {['全部', ...new Set(posts.map((post) => post.category))].map((label, i) => (
            <button key={label} type="button" aria-pressed={i === 0}>
              {label}
            </button>
          ))}
        </div>
        <label>
          <Search size={16} />
          <input type="search" aria-label="搜索文章" placeholder="搜索文章" />
        </label>
      </div>
      <p id="results" className="visually-hidden" role="status" />
      <div id="empty" hidden>
        <p>没有找到匹配的文章</p>
        <button className="text-link" type="button">
          清除筛选
        </button>
      </div>
      <Articles list={posts} heading="h2" />
    </div>
  )
}

export function Article({ post, next }: { post: Post; next?: Post }) {
  return (
    <article className="reading container">
      <div className="article-header">
        <a className="text-link" href={base + 'blog/'}>
          <ArrowLeft size={16} /> 全部文章
        </a>
        <h1>{post.title}</h1>
        <PostInfo post={post} />
      </div>
      <div className="columns">
        <nav className="toc" aria-label="本文目录">
          <h2>本文目录</h2>
          {post.sections.map((text, index) => (
            <a key={index} href={'#part-' + (index + 1)}>
              {text}
            </a>
          ))}
        </nav>
        <div className="prose">
          {post.blocks.map((html, index) => (
            <Fragment key={index}>
              {index > 0 && <Practice />}
              <div dangerouslySetInnerHTML={{ __html: html }} />
            </Fragment>
          ))}
          {next && (
            <a className="next" href={base + next.path}>
              <span>继续阅读</span>
              {next.title} <ArrowRight size={19} />
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

export function Guide() {
  return (
    <div className="manual container">
      <div className="section-title">
        <h1>使用手册</h1>
        <a className="text-link" href={base + 'Test-guide.pdf'} download="Test-使用手册.pdf">
          <Download size={16} /> 下载 PDF
        </a>
      </div>
      <p className="lede">
        第一次使用，可以先做本地自检。只测接口时，直接从<a href="#api">第 7 章</a>开始。
      </p>
      <div className="columns">
        <nav className="toc" aria-label="章节目录" dangerouslySetInnerHTML={{ __html: contents! }} />
        <div className="prose" dangerouslySetInnerHTML={{ __html: chapters! }} />
      </div>
    </div>
  )
}

export function Changelog() {
  return (
    <div className="changelog container">
      <div className="section-title">
        <h1>更新日志</h1>
        <a className="text-link" href={repository + '/releases'}>
          所有版本 <ArrowUpRight size={17} />
        </a>
      </div>
      <div className="prose" dangerouslySetInnerHTML={{ __html: changes }} />
    </div>
  )
}

export function Missing() {
  return (
    <div className="missing container">
      <p className="eyebrow">404</p>
      <h1>找不到这个页面</h1>
      <p className="lede">请检查网址，或从首页和博客重新查找。</p>
      <div className="actions">
        <a className="primary" href={base}>
          回到首页
        </a>
        <a className="secondary" href={base + 'blog/'}>
          查看博客
        </a>
      </div>
    </div>
  )
}
