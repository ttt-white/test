// Compare uncompressed bytes. Report compressed sizes separately so that a
// change to server compression cannot mask a larger startup dependency graph.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

const html = readFileSync('dist/index.html', 'utf8')
const initial = new Set(Array.from(html.matchAll(/(?:href|src)="\/assets\/([^"?]+\.(?:js|css))"/g), match => match[1]))
const files = readdirSync('dist/assets').filter(name => /\.(js|css)$/.test(name)).map(name => {
  const data = readFileSync(join('dist/assets', name))
  return { name, initial:initial.has(name), bytes:data.byteLength, gzip:gzipSync(data).byteLength }
}).sort((a,b)=>b.bytes-a.bytes)
const checks = []
for(const [ext, budget, chunk] of [['js',500,320],['css',90,25]]) {
  const assets = files.filter(row=>row.name.endsWith('.'+ext))
  const entry = assets.filter(row=>row.initial)
  if(!entry.length || entry.length !== [...initial].filter(name=>name.endsWith('.'+ext)).length) throw Error('Missing production assets for ' + ext)
  const sum = key=>entry.reduce((n,file)=>n+file[key],0)
  checks.push({asset:'Initial '+ext,bytes:sum('bytes'),gzip:sum('gzip'),budget})
  const biggest = assets.find(row=>!row.initial)
  if(biggest)checks.push({asset:'Largest async '+ext+' · '+biggest.name,bytes:biggest.bytes,gzip:biggest.gzip,budget:chunk})
}
mkdirSync('build',{recursive:true})
writeFileSync('build/web-budget.json',JSON.stringify({checks,files},null,2)+'\n')
console.table(checks.map(({asset,bytes,gzip,budget})=>({asset,KiB:(bytes/1024).toFixed(2),'gzip KiB':(gzip/1024).toFixed(2),'limit KiB':budget})))
if(checks.some(check=>check.bytes>check.budget*1024)) throw Error('Web budget exceeded. See build/web-budget.json')
