const theme = document.querySelector('#theme')
const system = matchMedia('(prefers-color-scheme: dark)')
const workspace = document.querySelector('.workspace .screenshot')
function currentTheme() {
  return document.documentElement.dataset.theme || (system.matches ? 'dark' : 'light')
}
function describeTheme() {
  const dark = currentTheme() === 'dark'
  const action = dark ? '切换为浅色主题' : '切换为深色主题'
  theme.setAttribute('aria-label', action)
  theme.title = action
  if (workspace) {
    // Respect an explicit site theme even when it differs from the OS preference.
    for (const source of workspace.querySelectorAll('source[data-dark]')) {
      source.media = dark ? source.dataset.dark : 'not all'
    }
    workspace.href = dark ? workspace.querySelector('[data-dark="all"]').srcset : workspace.querySelector('img').src
  }
}
theme.addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  describeTheme()
  try {
    localStorage.setItem('test-theme', next)
  } catch {
    // Private browsing can disable storage. The current document still switches themes.
  }
})
system.addEventListener('change', describeTheme)
describeTheme()
theme.hidden = false

const viewer = document.querySelector('#viewer')
if (viewer?.showModal) {
  const image = viewer.querySelector('img')
  for (const link of document.querySelectorAll('[data-shot]')) {
    link.setAttribute('aria-haspopup', 'dialog')
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      viewer.querySelector('strong').textContent = link.dataset.shot
      viewer.querySelector('a').href = image.src = link.href
      image.alt = link.querySelector('img').alt
      viewer.showModal()
      viewer.querySelector('button').focus()
    })
  }
  viewer.addEventListener('click', (event) => {
    if (event.target === viewer) viewer.close()
  })
}

for (const practice of document.querySelectorAll('#practice, #demo-form')) {
  practice.addEventListener('submit', (event) => {
    event.preventDefault()
    const { project, environment, preview } = practice.elements
    preview.value = project.value.trim() + ' · ' + environment.value
  })
  practice.querySelector('button').disabled = false
}

const filter = document.querySelector('.filter')
if (filter) {
  const input = filter.querySelector('input')
  const articles = Array.from(document.querySelectorAll('[data-category]'))
  const categories = filter.querySelectorAll('button')
  const empty = document.querySelector('#empty')
  const results = document.querySelector('#results')
  const url = new URL(location.href)
  input.value = url.searchParams.get('q') ?? ''
  let active = Array.from(categories).find((button) => button.textContent === url.searchParams.get('category')) ?? categories[0]
  function update() {
    const query = input.value.trim().toLowerCase()
    let count = 0
    categories.forEach((button) => button.setAttribute('aria-pressed', String(button === active)))
    for (const article of articles) {
      const match = active === categories[0] || active.textContent === article.dataset.category
      article.hidden = !match || !article.textContent.toLowerCase().includes(query)
      if (!article.hidden) count++
    }
    results.textContent = '找到 ' + count + ' 篇文章'
    empty.hidden = count !== 0
    if (query) url.searchParams.set('q', input.value.trim())
    else url.searchParams.delete('q')
    if (active !== categories[0]) url.searchParams.set('category', active.textContent)
    else url.searchParams.delete('category')
    if (url.href !== location.href) history.replaceState(null, '', url)
  }
  for (const button of categories) {
    button.addEventListener('click', () => {
      active = button
      update()
    })
  }
  input.addEventListener('input', update)
  empty.querySelector('button').addEventListener('click', () => {
    active = categories[0]
    input.value = ''
    update()
    input.focus()
  })
  update()
  filter.hidden = false
}

const search = document.querySelector('#search')
const openSearch = document.querySelector('#open-search')
if (search.showModal) {
  const input = search.querySelector('input')
  const template = search.querySelector('template')
  const empty = search.querySelector('.hits p')
  const links = Array.from(template.content.querySelectorAll('a'))
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) openSearch.querySelector('kbd').dataset.key = 'Ctrl K'
  function showSearch() {
    if (!search.open) {
      if (template.isConnected) template.replaceWith(template.content)
      search.showModal()
    }
    input.focus()
    input.select()
  }
  openSearch.addEventListener('click', showSearch)
  openSearch.hidden = false
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.isComposing && !viewer?.open) {
      event.preventDefault()
      showSearch()
    }
  })
  search.addEventListener('click', (event) => {
    if (event.target === search || event.target.closest('button, a')) search.close()
  })
  input.addEventListener('input', () => {
    const terms = input.value.trim().toLowerCase().split(/\s+/)
    for (const link of links) {
      const content = (link.textContent + ' ' + (link.dataset.hint || '')).toLowerCase()
      link.hidden = !terms.every((term) => content.includes(term))
    }
    empty.hidden = links.some((link) => !link.hidden)
  })
  search.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    const matches = links.filter((link) => !link.hidden)
    if (event.key === 'Enter' && event.target === input) {
      event.preventDefault()
      matches[0]?.click()
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = [input, ...matches]
    const i = items.indexOf(event.target)
    items[(i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
  })
}

const toc = document.querySelector('.toc')
if (toc) {
  const links = Array.from(toc.querySelectorAll('a'))
  const sections = links.map((link) => document.getElementById(link.hash.slice(1)))
  let current
  function updateSection() {
    const active = sections.findLastIndex((section) => section.getBoundingClientRect().top <= 110)
    if (current === active) return
    links[current]?.removeAttribute('aria-current')
    links[active]?.setAttribute('aria-current', 'location')
    current = active
  }
  document.addEventListener('scroll', updateSection, { passive: true })
  updateSection()
}

if (navigator.clipboard?.writeText) {
  function enableCopy(button, target) {
    let timer
    button.hidden = false
    button.addEventListener('click', async () => {
      const block = target()
      const lineNodes = block.querySelectorAll('.code-line')
      const text = lineNodes.length ? Array.from(lineNodes, (line) => line.textContent).join('\n') : block.textContent.trimEnd()
      const label = button.getAttribute('aria-label') || '复制'
      try {
        await navigator.clipboard.writeText(text)
        button.dataset.copied = 'true'
        button.title = '已复制'
      } catch {
        const range = document.createRange()
        range.selectNodeContents(block)
        const selection = getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        button.title = '请手动复制'
      }
      if (button.classList.contains('copy')) button.textContent = button.title
      clearTimeout(timer)
      timer = setTimeout(() => {
        button.title = label
        delete button.dataset.copied
        if (button.classList.contains('copy')) button.textContent = '复制'
      }, 2000)
    })
  }
  const demoCopy = document.querySelector('.copy-code')
  if (demoCopy) enableCopy(demoCopy, () => document.querySelector('.case:not([hidden]) pre'))
  for (const block of document.querySelectorAll('.prose pre')) {
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'copy'
    copy.textContent = '复制'
    copy.setAttribute('aria-live', 'polite')
    const container = document.createElement('div')
    container.className = 'snippet'
    container.dataset.language = block.firstElementChild?.className.replace('language-', '') || 'text'
    block.before(container)
    container.append(block, copy)
    enableCopy(copy, () => block)
  }
}
