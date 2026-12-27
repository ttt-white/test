// Compare uncompressed bytes. Report compressed sizes separately so that a
// change to server compression cannot mask a larger startup dependency graph.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const html = readFileSync('dist/index.html', 'utf8')
const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))
// Include static dependencies of the inspector that is opened automatically
// when the initial case has history. Leave user-triggered dialogs out.
function includeChunk(key, assets, visited = new Set()) {
  if (visited.has(key)) return
  visited.add(key)
  const entry = manifest[key]
  if (!entry) throw Error('Missing build manifest entry for ' + key)
  for (const file of [entry.file, ...(entry.css ?? [])]) assets.add(file.replace(/^assets\//, ''))
  for (const dependency of entry.imports ?? []) includeChunk(dependency, assets, visited)
}
const initial = new Set(Array.from(html.matchAll(/(?:href|src)="\/assets\/([^"?]+\.(?:js|css))"/g), (match) => match[1]))
includeChunk('index.html', initial)
// An empty browser preview fetches its fixtures. On desktop, the native
// library supplies existing cases, and may open the inspector on first load.
const history = new Set(initial)
includeChunk('e2e/examples.json', initial)
includeChunk('src/components/Execution.tsx', history)
const files = readdirSync('dist/assets')
  .filter((name) => /\.(js|css)$/.test(name))
  .map((name) => {
    const data = readFileSync(join('dist/assets', name))
    return {
      name,
      initial: initial.has(name),
      history: history.has(name),
      bytes: data.byteLength,
      gzip: gzipSync(data).byteLength,
    }
  })
  .sort((a, b) => b.bytes - a.bytes)
const checks = []
for (const [ext, budget, chunk] of [
  ['js', 500, 320],
  ['css', 90, 25],
]) {
  const assets = files.filter((row) => row.name.endsWith('.' + ext))
  for (const [label, bundle] of [
    ['Initial', initial],
    ['With history', history],
  ]) {
    const entry = assets.filter((row) => bundle.has(row.name))
    if (!entry.length || entry.length !== [...bundle].filter((name) => name.endsWith('.' + ext)).length)
      throw Error('Missing production assets for ' + label + ' ' + ext)
    const sum = (key) => entry.reduce((n, file) => n + file[key], 0)
    checks.push({ asset: label + ' ' + ext, bytes: sum('bytes'), gzip: sum('gzip'), budget })
  }
  const biggest = assets.find((row) => !row.initial)
  if (biggest)
    checks.push({ asset: 'Largest async ' + ext + ' · ' + biggest.name, bytes: biggest.bytes, gzip: biggest.gzip, budget: chunk })
}
mkdirSync('build', { recursive: true })
writeFileSync('build/web-budget.json', JSON.stringify({ checks, files }, null, 2) + '\n')
console.table(
  checks.map(({ asset, bytes, gzip, budget }) => ({
    asset,
    KiB: (bytes / 1024).toFixed(2),
    'gzip KiB': (gzip / 1024).toFixed(2),
    'limit KiB': budget,
  })),
)
if (checks.some((check) => check.bytes > check.budget * 1024)) throw Error('Web budget exceeded. See build/web-budget.json')
