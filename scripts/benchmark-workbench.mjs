import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { preview } from 'vite'
import { prepareFixture,measureFixture } from './workbench-metrics.mjs'

const scenarios = [{size:1000},{size:5000},{size:1000,history:true}]
const rounds = 5
const p95 = values => values.length ? values.toSorted((a,b)=>a-b)[Math.ceil(.95*values.length)-1] : null
const native=process.argv.includes('--webview')
const run=promisify(execFile)
async function webViewSamples(url) {
  if(process.platform!=='darwin')throw Error('WKWebView requires macOS')
  const dir=mkdtempSync(join(tmpdir(),'workbench-wk-'))
  try{
    const executable=join(dir,'measure')
    const scripts=join(dir,'metrics.json')
    const tasks=scenarios.flatMap(scenario=>Array(rounds).fill(scenario).map(config=>[
      'const report=value=>window.webkit.messageHandlers.results.postMessage(value)',
      'try{('+prepareFixture.toString()+')('+JSON.stringify(config)+')',
      'window.addEventListener("load",()=>('+measureFixture.toString()+')('+JSON.stringify(config)+').then(report,e=>report(String(e))))',
      '}catch(e){report(String(e))}',
    ].join(';')))
    writeFileSync(scripts,JSON.stringify(tasks))
    await run('/usr/bin/swiftc',['-parse-as-library','scripts/benchmark-webview.swift','-o',executable],{timeout:90000})
    return JSON.parse((await run(executable,[url,scripts],{timeout:180000})).stdout)
  }finally{rmSync(dir,{recursive:true,force:true})}
}
const server = await preview({logLevel:'error',preview:{host:'127.0.0.1',port:0,strictPort:false,open:false}})
const url=server.resolvedUrls.local[0]
const browser=native?null:await chromium.launch({headless:true})
async function exerciseTree(page,size){
  const group=page.locator('.project-toggle').first()
  await group.focus()
  await page.keyboard.press('End')
  await expect(page.locator('.case-link:focus')).toContainText(String(size-1).padStart(5,'0'))
  await page.keyboard.press('Home')
  await expect(group).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(group).toHaveAttribute('aria-expanded','false')
  await page.keyboard.press('ArrowRight')
  await expect(group).toHaveAttribute('aria-expanded','true')
  await page.getByText('全选',{exact:true}).click()
  await expect(page.getByRole('button',{name:'清空已选 ('+size+')'})).toBeVisible()
  await page.getByText('全选',{exact:true}).click()
  await page.keyboard.press('Control+f')
  await expect(page.getByLabel('搜索用例')).toBeFocused()
  const tree=page.locator('.project-tree')
  await tree.evaluate(el=>{el.scrollTop=3200})
  await expect(page.locator('[data-list-index="100"]')).toBeVisible()
  await page.getByRole('navigation').getByRole('button',{name:'运行环境'}).click()
  await page.locator('.runtime-page').waitFor()
  await page.getByRole('navigation').getByRole('button',{name:'端到端测试'}).click()
  await expect.poll(()=>tree.evaluate(el=>el.scrollTop)).toBe(3200)
  await expect(page.locator('#case-steps')).toHaveValue(/测{20}$/)
}
const results=[]
try{
  const samples=native?await webViewSamples(url):null
  for(const scenario of scenarios){
    const runs=[]
    for(let i=0;i<rounds;i++){
      let result
      if(native){result=samples.shift()}else{
      const page=await browser.newPage({viewport:{width:1280,height:820},colorScheme:'light'})
      if(!scenario.history){
        // Seed before timing a fresh navigation. No workbench asset is preloaded.
        await page.route('**/__fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
        await page.goto(url+'__fixture')
        await page.evaluate(prepareFixture,scenario)
        await page.unroute('**/__fixture')
      }
      await page.addInitScript(prepareFixture,{...scenario,seed:false})
      await page.goto(url)
      result=await page.evaluate(measureFixture,scenario)
      assert.notEqual(result.longest,null,'Long task API required on Chromium')
      if(i===0&&!scenario.history)await exerciseTree(page,scenario.size)
      await page.close()
      }
      console.log(scenario.size,scenario.history?'history':'cases',i+1,{ready:result.firstPaint,edit:p95(result.edits),filter:p95(result.filters),page:p95(result.pages),mounted:result.mounted,longest:result.longest})
      runs.push(result)
    }
    const summary={size:scenario.size,kind:scenario.history?'history':'cases',edit:p95(runs.flatMap(r=>r.edits)),filter:p95(runs.flatMap(r=>r.filters)),page:p95(runs.flatMap(r=>r.pages)),mounted:Math.max(...runs.map(r=>r.mounted)),longest:runs.some(r=>r.longest===null)?null:Math.max(...runs.map(r=>r.longest))}
    results.push({summary,runs})
  }
  console.table(results.map(r=>r.summary))
  mkdirSync('build',{recursive:true})
  writeFileSync('build/benchmark-'+(native?'webview':'chromium')+'.json',JSON.stringify({browser:native?'System WKWebView':browser.version(),results},null,2)+'\n')
  for(const {summary:r,runs} of results){
    if(r.kind==='history') {
      assert.equal(r.mounted,30)
      assert(runs.every(run=>run.historyReads===34&&run.detailReads===34),'Expected one page and detail read per navigation')
    }else{
      assert(r.edit<=50 && r.filter<=100 && r.mounted<=100 && (r.longest===null || r.longest<=100),'Performance budget missed for '+r.size+' cases')
    }
  }
}finally{await browser?.close();await server.close()}
