import assert from 'node:assert/strict'
import { test } from 'node:test'
import { macIdentity, matchesMacIdentity } from './macos-signing.ts'
import { releaseNotes } from './release-notes.mjs'

test('自签名证书按指纹匹配，忽略同名证书和有效身份统计', () => {
  const label = '"Test Local Code Signing (com.example.apptest)"'
  const other = '  1) ' + 'A'.repeat(40) + ' ' + label
  const match = '  2) ' + macIdentity.toLowerCase() + ' ' + label + ' (CSSMERR_TP_NOT_TRUSTED)'
  assert(matchesMacIdentity([other, match, '  0 valid identities found'].join('\n')))
  assert(!matchesMacIdentity(other))
  assert(!matchesMacIdentity('  1) ' + macIdentity + '1 ' + label))
  assert(!matchesMacIdentity('  0 valid identities found'))
})

const title = '## [1.2.0] - 2026-12-27'
const notes = '### 新增\n\n- 可在客户端检查更新。'
const log = [title, notes, '## [1.1.0] - 2026-11-02', '### 修复\n\n- 修复安装问题。'].join('\n\n')

test('仅选取当前版本的中文正文，支持未发布章节和 Windows 换行', () => {
  const text = '# 更新日志\n\n## [未发布]\n\n' + log
  assert.equal(releaseNotes(text.replaceAll('\n', '\r\n'), '1.2.0'), notes)
})
test('拒绝未填写、占位、英文、重复或版本不一致的日志', () => {
  for (const input of [
    '',
    title,
    title + '\n### 新增',
    title + '\n### 新增\n- TODO 待补充',
    title + '\n### 修复\n- Fix updates',
    log + '\n' + log,
    log.replace('12-27', '02-31'),
    log.replace('### 新增', '### Added'),
  ]) {
    assert.throws(() => releaseNotes(input, '1.2.0'))
  }
  for (const version of ['1.1.0', '1.2.1', 'v1.2.0', '1.2.0-rc.1', '01.2.0', '../1.2.0'])
    assert.throws(() => releaseNotes(log, version))
})

test('拒绝英文段落、未分类条目、空分类、错序版本与非法日期', () => {
  for (const input of [
    log + '\n\nAn English summary.',
    log + '\n### Fixed\n- 修复问题。',
    log + '\n### 安装说明',
    log.replace('### 新增', '### 改进\n### 新增'),
    log.replace('### 新增', '- 新功能\n### 新增'),
    log.replace('修复安装问题。', '暂无。'),
    log.replace('1.1.0', '1.10.0'),
    log.replace('1.1.0', '1.01.0'),
    log.replace('11-02', '12-28'),
    log + '\n## [未发布]',
  ])
    assert.throws(() => releaseNotes(input, '1.2.0'))
  assert.equal(releaseNotes(log.replace('1.2.0', '1.10.0').replace('1.1.0', '1.9.0'), '1.10.0'), notes)
})
