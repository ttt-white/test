import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const semver = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const category = /^### (新增|改进|修复|变更|移除|安全|安装说明|升级说明)$/
const placeholder = /待补充|待填写|待完善|占位符|TODO|TBD|FIXME|^- (?:暂无|无|略)[。！]?$/i

function validateNotes(lines, version) {
  let heading = ''
  let items = 0
  for (const line of lines) {
    if (!line.trim()) continue
    if (category.test(line)) {
      assert(!heading || items, version + ' 的更新分类为空 ' + heading)
      heading = line
      items = 0
    } else {
      assert(
        heading && line.startsWith('- ') && /\p{Script=Han}/u.test(line) && !placeholder.test(line),
        '请在 ' + version + ' 的中文分类下用短横线列出具体的中文更新条目',
      )
      items++
    }
  }
  assert(items, '请为 ' + version + ' 添加中文分类和具体的更新条目')
}

// Keep the same Markdown sections MyGo reads when generating the update feed.
function releases(text, version) {
  assert(typeof version === 'string' && semver.test(version), '正式版版本号应为 主版本.次版本.修订号')
  const [, ...sections] = text.replaceAll('\r\n', '\n').split(/^## /m)
  const entries = []
  let previousDate
  for (const [index, section] of sections.entries()) {
    const [title, ...lines] = section.split('\n')
    if (index === 0 && title === '[未发布]') continue
    const match = /^\[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/.exec(title)
    assert(match && semver.test(match[1]), '请使用 ## [版本号] - YYYY-MM-DD 标题')
    const [, number, date] = match
    assert(Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date), '更新日志日期无效 ' + date)
    const previous = entries.at(-1)
    if (previous) {
      assert(previous.version.localeCompare(number, 'en', { numeric: true }) > 0, '版本号应从新到旧排列且不能重复 ' + number)
      assert(date <= previousDate, '请按发布日期倒序排列更新日志 ' + date)
    }
    validateNotes(lines, number)
    entries.push({ version: number, notes: lines.join('\n').trim() })
    previousDate = date
  }
  assert(entries[0]?.version === version, '请在 CHANGELOG.md 顶部补充 ' + version + ' 的中文更新日志')
  return entries
}

export function releaseNotes(text, version) {
  return releases(text, version)[0].notes
}

export function readRelease() {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const [current, ...history] = releases(readFileSync('CHANGELOG.md', 'utf8'), version)
  return { ...current, tag: 'v' + version, history }
}
