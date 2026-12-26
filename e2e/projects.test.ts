import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { projectOptions, projectPath, projectTree } from '../src/lib/projects.ts'
import type { TestCase } from '../src/mygo'

const groups = [
  { id: 'a', name: '项目 A', parentID: '' },
  { id: 'b', name: '账户', parentID: 'a' },
  { id: 'c', name: '注册', parentID: 'b' },
  { id: 'd', name: '项目 B', parentID: '' },
]
const row = (name: string, projectID: string): TestCase => ({
  id: name,
  name,
  projectID,
  url: 'https://example.test',
  steps: '',
  expected: '',
  mode: 'ai',
  script: '',
  egoScript: '',
  yaml: '',
})
const rows = [row('提交', 'c'), row('返回', 'b'), row('新用户', 'd'), row('散项', '')]
await test('project filtering preserves paths and scopes selection to matches', () => {
  const all = projectTree(groups, rows)
  assert.deepEqual(all.ids, ['提交', '返回', '新用户', '散项'])
  assert.deepEqual(all.children[0]?.ids, ['提交', '返回'])
  const match = projectTree(groups, rows, ' 提交 ')
  assert.deepEqual(match.ids, ['提交'])
  assert.equal(match.children[0]?.children[0]?.children[0]?.project.name, '注册')
  assert.deepEqual(projectTree(groups, rows, '账户').ids, ['提交', '返回'])
  assert.deepEqual(projectTree(groups, rows, '项目 b').ids, ['新用户'])
  assert.deepEqual(projectTree(groups, rows, '不存在').children, [])
})
await test('a group cannot be moved underneath itself, even with many nested children', () => {
  const deep = Array.from({ length: 50 }, (_, i) => ({ id: String(i), parentID: i ? String(i - 1) : '', name: '嵌套' + i }))
  assert.equal(projectOptions(deep, '3').length, 3)
  assert.equal(projectPath(deep, '49').length, 50)
  assert.deepEqual(projectTree(deep, [row('末级', '49')]).ids, ['末级'])
  assert.deepEqual(
    projectOptions(groups, 'b').map((g) => g.value),
    ['a', 'd'],
  )
})
