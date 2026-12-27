import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const b=await chromium.launch()
try {
 const p=await b.newPage()
 await p.goto(pathToFileURL('public/user-guide.html').href)
 await p.emulateMedia({media:'print'})
 const stats=await p.evaluate(()=>({chapters:[...document.querySelectorAll('section')].map(x=>x.id), broken:[...document.links].filter(a=> !document.querySelector(a.hash)).map(a=>a.hash), pages:document.querySelectorAll('nav a').length }))
 assert.deepEqual(stats.broken,[]); assert.equal(stats.pages,14);assert.equal(stats.chapters.length,14);
 await p.pdf({path:'output/pdf/TestWing-测翼使用手册.pdf',printBackground:true,preferCSSPageSize:true,outline:true,tagged:true})
} finally {await b.close()}
