// Build from a clean commit, then publish its exact, verified artifacts as a single GitHub Release.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { updates } from './distribution.ts'
import { hasMacIdentity, verifyMacArchive, verifyMacImage } from './macos-signing.ts'
import { readRelease } from './release-notes.mjs'
import { hash, verifyUpdateFile } from './release-signature.mjs'

const { version, tag, notes, history } = readRelease()
const repo = updates.github
const root = 'https://github.com/' + repo + '/releases/download/' + tag + '/'
const targets = ['darwin-arm64', 'darwin-amd64', 'windows-amd64']
const releases = resolve('build/releases')
const dest = join(releases, tag)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const sha = () => git('rev-parse', 'HEAD')
const clean = () => assert(!git('status', '--porcelain'), '请先检查并提交工作区改动，包括版本号和中文更新日志')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const installers = [
  ['macOS · Apple 芯片', 'test-' + version + '-darwin-arm64.dmg', 'portable/darwin-arm64/Test-arm64.dmg'],
  ['macOS · Intel', 'test-' + version + '-darwin-amd64.dmg', 'portable/darwin-amd64/Test-amd64.dmg'],
  ['Windows x64 · 安装版', 'test-setup-' + version + '-amd64.exe', 'windows-amd64/test-setup-' + version + '-amd64.exe'],
  ['Windows x64 · 便携版', 'test-' + version + '-windows-amd64.zip', 'windows-amd64/Test-windows-x64.zip'],
]
const body = [
  notes,
  '### 下载',
  installers.map(([label, file]) => '[' + label + '](' + root + file + ')').join(' · '),
  '首次安装请选择上面的安装包。客户端会自动选择对应平台的更新文件。可用 [SHA-256 校验清单](' +
    root +
    'SHA256SUMS.txt) 核对下载内容。',
  'macOS 版使用项目自签名证书，尚未通过 Apple 公证。Windows 安装程序没有发布者代码签名。',
].join('\n\n')

// Recheck MyGo's signed file statement before publishing. Never upload a directory glob.
function collect(dir, copy = false) {
  const files = []
  function add(name, source) {
    assert(!files.includes(name), '重复文件 ' + name)
    const output = join(dir, name)
    if (copy) copyFileSync(join('build', source), output)
    assert(statSync(output).size > 0, '文件为空 ' + name)
    files.push(name)
    return output
  }
  for (const [, name, source] of installers) {
    const output = add(name, source)
    if (name.endsWith('.dmg')) verifyMacImage(output)
  }
  for (const target of targets) {
    const name = 'update-' + target + '.json'
    const manifest = json(add(name, join(target, name)))
    assert.equal(manifest.version, version)
    assert.equal(manifest.notes, notes, '签名更新包和当前中文日志不一致')
    // MyGo includes the last 20 releases for users who skip versions.
    assert.deepEqual(manifest.changelog ?? [], history.slice(0, 20), '更新清单和中文历史日志不一致')
    function checkFile(file, kind, from = '') {
      const name = 'test-' + (from ? from + '-to-' : '') + version + '-' + target + (from ? '.delta' : '.tar.gz')
      assert.equal(file.url, root + name)
      const output = add(name, join(target, name))
      verifyUpdateFile(output, file, { target, version, kind, from })
      if (kind === 'archive' && target.startsWith('darwin-')) verifyMacArchive(output)
    }
    checkFile(manifest, 'archive')
    for (const delta of manifest.deltas ?? []) {
      assert(/^\d+\.\d+\.\d+$/.test(delta.from))
      checkFile(delta, 'delta', delta.from)
    }
  }
  const checksums = files.map((name) => hash(join(dir, name)) + '  ' + name + '\n').join('')
  const list = join(dir, 'SHA256SUMS.txt')
  if (copy) writeFileSync(list, checksums)
  else assert.equal(readFileSync(list, 'utf8'), checksums, '安装包有变动，请重新构建')
  return [...files, 'SHA256SUMS.txt']
}

function build() {
  assert.equal(process.platform, 'darwin', '整套发布包需要在 macOS 构建')
  assert(hasMacIdentity(), '钥匙串中缺少 Test 的固定代码签名证书或私钥，不能使用临时签名发布')
  clean()
  const commit = sha()
  const env = { ...process.env }
  if (!env.MYGO_UPDATER_PRIVATE_KEY) {
    env.MYGO_UPDATE_KEY_FILE ||= join(homedir(), 'Library/Application Support/mygo/update-keys/ttt-white-test/mygo-update.key')
    assert(existsSync(env.MYGO_UPDATE_KEY_FILE), '找不到签名私钥，请指定 MYGO_UPDATE_KEY_FILE')
  }
  const run = (program, args, environment = process.env) => execFileSync(program, args, { env: environment, stdio: 'inherit' })
  run('pnpm', ['generate'])
  run('pnpm', ['build:web'])
  clean()
  for (const target of targets) {
    run(
      process.execPath,
      [
        'scripts/mygo.mjs',
        'build',
        '-platform',
        target.replace('-', '/'),
        '-skip-build-command',
        ...(target.startsWith('darwin') ? ['--portable'] : []),
      ],
      env,
    )
  }
  clean()
  assert.equal(sha(), commit, '构建期间发生了新的提交')
  mkdirSync(releases, { recursive: true })
  const dir = mkdtempSync(join(releases, '.pack-'))
  try {
    const files = collect(dir, true)
    writeFileSync(join(dir, 'release.json'), JSON.stringify({ commit, tag, files, checksum: hash(join(dir, 'SHA256SUMS.txt')) }))
    if (existsSync(dest)) renameSync(dest, mkdtempSync(join(releases, '.previous-' + tag + '-')) + '/packages')
    renameSync(dir, dest)
    console.log('已验证所有安装包、更新签名和中文日志', dest)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function publish() {
  clean()
  const commit = sha()
  const meta = json(join(dest, 'release.json'))
  assert.equal(meta.commit, commit, '当前提交与构建记录不同，请重新构建')
  assert.equal(meta.tag, tag)
  const files = collect(dest)
  assert.deepEqual(meta.files, files)
  assert.equal(meta.checksum, hash(join(dest, 'SHA256SUMS.txt')))
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()
  const api = (path) => JSON.parse(gh('api', 'repos/' + repo + '/' + path))
  assert.equal(api('git/ref/heads/main').object.sha, commit, '请先推送当前提交到目标仓库 main 分支')
  const existing = api('releases?per_page=100')
  assert(!existing.some((r) => r.tag_name === tag && !r.draft), '该版本已发布，请使用新版本号')
  const previous = existing.find((r) => !r.draft && !r.prerelease)
  if (previous) {
    assert(tag.localeCompare(previous.tag_name, 'en', { numeric: true }) > 0, '版本号必须递增')
    assert(
      history.some((entry) => 'v' + entry.version === previous.tag_name),
      '请保留上一正式版的中文更新日志',
    )
  }
  const draft = existing.find((r) => r.tag_name === tag && r.draft)
  if (!draft) {
    assert(!git('ls-remote', '--tags', 'https://github.com/' + repo + '.git', 'refs/tags/' + tag), '该标签已存在，请检查远端版本')
    gh('release', 'create', tag, '-R', repo, '--target', commit, '--draft', '--title', 'Test ' + tag, '--notes', body)
  } else assert.equal(draft.target_commitish, commit, '已有其他提交的同名草稿')
  const view = () =>
    JSON.parse(gh('release', 'view', tag, '-R', repo, '--json', 'databaseId,isDraft,body,assets,targetCommitish'))
  const info = view()
  assert(
    info.isDraft && info.targetCommitish === commit && info.body.replaceAll('\r\n', '\n').trim() === body,
    '请检查该版本的发布草稿和说明',
  )
  const missing = files.filter((name) => !info.assets.some((a) => a.name === name))
  if (missing.length)
    execFileSync('gh', ['release', 'upload', tag, '-R', repo, ...missing.map((name) => join(dest, name))], { stdio: 'inherit' })
  const remote = api('releases/' + info.databaseId)
  assert(remote.draft && remote.assets.length === files.length, '草稿附件数量不匹配')
  for (const name of files) {
    const artifact = remote.assets.find((a) => a.name === name)
    assert.equal(artifact?.state, 'uploaded', name)
    assert.equal(artifact.digest, 'sha256:' + hash(join(dest, name)), name + ' 远端校验失败')
  }
  gh('release', 'edit', tag, '-R', repo, '--draft=false', '--latest')
  const latest = api('releases/latest')
  assert.equal(latest.tag_name, tag, '请核对 GitHub 最新正式版')
  console.log('已发布', latest.html_url)
}

switch (process.argv[2]) {
  case 'check':
    console.log(tag + ' 中文日志校验通过')
    break
  case 'build':
    build()
    break
  case 'publish':
    publish()
    break
  default:
    throw Error('请选择 check、build 或 publish')
}
