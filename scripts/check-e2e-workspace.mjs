// Production UI checks. Every native call and every HTTP response stays local.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { chromium,expect } from '@playwright/test'
import { preview } from 'vite'
import { mockDesktop,seed } from './workbench-fixture.mjs'

function bridge(){
  const call=window.fakeCall
  const result=call('RunDetail','run-0')
  const stamp=result.started
  result.workers=2
  result.report=true
  result.cases[0].steps=[{at:stamp-500,order:1,status:'passed',text:'创建订单',duration:120}]
  result.cases[1].steps.forEach((s,i)=>{s.order=i+2})
  result.cases[1].steps[1].error=result.cases[1].error
  result.cases[1].failureKind='断言'
  result.cases[1].capture={count:2,version:'1',truncated:false,calls:[
    {step:1,method:'GET',at:stamp+60,path:'/login',query:[],status:200,elapsed:35},
    {step:2,method:'POST',at:stamp+8100,path:'/orders/{param1}',query:['page'],status:403,elapsed:121},
  ]}
  const components = [
    ['node','Node.js','24.2.0','ready',false],['npm','npm','11.2.0','ready',false],
    ['playwright','Playwright','1.66.1','ready',true],['base','YAML 基础组件','4.3.3-17.4.2','ready',true],
    ['midscene','Midscene','1.21.2','ready',true],['chromium','Chromium','','missing',true],
    ['chromium-headless-shell','Chromium Headless Shell','161','ready',true],['ffmpeg','Playwright FFmpeg','','ready',true],
    ['chrome','Google Chrome','','missing',false],['system-ffmpeg','系统 FFmpeg','','missing',false],['ego','ego lite','','missing',false],
  ].map(([id,name,version,status,installable])=>({id,name,version,status,installable,size:status==='ready'?5242880:0,message:id==='chromium'?'可视化执行与录制':'',path:status==='ready'?'/tmp/fixture/Library/Application Support/Midscene Workbench/runtime/'+id:''}))
  window.progress={}
  window.testRun=result
  window.testBoard={...call('Board'),active:[]}
  window.testVersion=1
  window.mygo={window:{setTitle:()=>{}},callWith:async(name,args)=>{
    const method=name.split('.').at(-1)
    const [id]=args
    const info={components,external:true,manual:false,install:window.progress}
    if(['BoardChanges','RuntimeStatus','CheckRuntime','InstallRuntime','CancelRuntimeInstall','RuntimeInstallStatus','RecentResults','RunDetail'].includes(method))window.calls.push([method,id])
    switch(method){
      case 'BoardChanges':return id===String(window.testVersion)?{version:id}:{version:String(window.testVersion),board:structuredClone(window.testBoard)}
      case 'RecentResults':return {cases:result.cases.map(item=>({case:item,runID:result.id})),suites:[],latestID:result.id,latestWebID:result.id}
      case 'RunDetail':return id===result.id?structuredClone(result):call(method,id)
      case 'RuntimeStatus':case 'CheckRuntime':return structuredClone(info)
      case 'InstallRuntime':
        window.progress={id:String(Date.now()),component:id,stage:'1/1 · Chromium',status:'running',progress:34,error:''}
        return structuredClone(window.progress)
      case 'CancelRuntimeInstall':window.progress.status='canceled';window.progress.stage='已取消';return
      case 'RuntimeInstallStatus':
        if(window.progress.status==='done')components.find(c=>c.id==='chromium').status='ready'
        return structuredClone(window.progress)
      default:return call(method,...args)
    }
  }}
}
const server=await preview({logLevel:'error',preview:{host:'127.0.0.1',port:0,strictPort:false,open:false}})
const url=server.resolvedUrls.local[0]
const browser=await chromium.launch()
const errors=[]
try{
  const page=await browser.newPage({viewport:{width:1280,height:820},reducedMotion:'reduce'})
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort())
  await page.addInitScript({content:'('+mockDesktop.toString()+')('+JSON.stringify(seed)+');('+bridge.toString()+')()'})
  await page.goto(url)
  const btn=(name,root=page)=>root.getByRole('button',{name,exact:true})
  const rail=page.getByRole('navigation',{name:'工作空间'})
  const tab=name=>btn(name,rail).click()
  const pane=name=>btn(name,page.getByRole('group',{name:'工作区分区'})).click()
  const inspector=page.locator('.inspector')
  const panel=page.locator('.execution-panel')
  const active=panel.locator('.timeline-row[aria-current]')
  const dialog=page.getByRole('dialog')
  const shot=async(name)=>{
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
    if(process.env.WB_UI_SHOTS)await page.screenshot({path:join(process.env.WB_UI_SHOTS,name+'.png')})
    const over=await page.evaluate(()=>Array.from(document.querySelectorAll('body,.work-area,.test-toolbar,.test-toolbar .tools,.e2e-workspace,.project-list,.panel-heading,.case-form,.runtime-page,.runtime-items,.inspector,.execution-panel,.execution-head,.inspection-tabs,.pane-switch')).filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]))
    assert.deepEqual(over,[],name+' '+JSON.stringify(over))
  }
  await expect(inspector).toContainText('第 2 步 · 断言失败')
  await expect(inspector).toContainText('403')
  await expect(active).toContainText('核对状态码')
  await expect(page.locator('.workspace-status')).toContainText('已完成 2/2')
  assert(!await page.evaluate(()=>window.calls.some(([m])=>m==='InstallRuntime'||m==='HistoryPage')))
  await shot('e2e-failure')
  await btn('只看失败').click()
  await expect(panel.locator('.timeline-row')).toHaveCount(1)
  await btn('清空筛选').click()
  await btn('请求摘要').click()
  await panel.locator('.timeline-row').filter({hasText:'/orders/{param1}'}).click()
  await expect(inspector).toContainText('查询参数名 · page')
  await expect(inspector).toContainText('已固定')
  await btn('执行步骤').click()
  await panel.locator('.timeline-row').filter({hasText:'打开页面'}).click()
  await expect(inspector).toContainText('/login')
  await expect(inspector).not.toContainText('/orders/')
  await btn('取消固定').click()
  await expect(active).toContainText('核对状态码')
  await btn('截图',inspector).click()
  await expect(inspector.getByText('用例结束截图',{exact:true})).toBeVisible()
  await expect(inspector.locator('img')).toHaveCount(1)
  await btn('截图对照',inspector).click()
  await expect(dialog.locator('img')).toHaveCount(2)
  await btn('标记差异').click()
  await expect(dialog).toContainText('差异像素 0 / 1')
  await page.keyboard.press('Escape')
  await btn('历史',inspector).click()
  await inspector.getByText(/上次通过 ·/).click()
  await expect(dialog).toContainText('每日回归 99')
  await page.keyboard.press('Escape')
  await btn('详情',inspector).click()
  await btn('修复建议',inspector).click()
  await expect(dialog).toContainText('核对业务预期')
  await page.keyboard.press('Escape')
  await btn('单条重跑').click()
  await expect(dialog).toContainText('登录验证')
  assert.deepEqual(await page.evaluate(()=>window.calls.findLast(([m])=>m==='PreviewRun')[1]),{retryID:'run-0',caseIDs:['b']})
  await page.keyboard.press('Escape')
  console.log('PASS first failure, pinned HTTP summary, screenshot worker, history, repair and single-case retry')
  if(process.env.WB_UI_VIDEO==='1'){
    const video=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x90:r=10:d=15','-c:v','libvpx','-f','webm','pipe:1'])
    await page.route('**/fixture.webm*',route=>route.fulfill({body:video,contentType:'video/webm'}))
    await btn('录屏',inspector).click()
    await expect.poll(()=>inspector.locator('video').evaluate(el=>el.currentTime)).toBeCloseTo(8,1)
    await panel.locator('.timeline-row').last().click()
    await expect.poll(()=>inspector.locator('video').evaluate(el=>el.currentTime)).toBeCloseTo(10.5,1)
    await btn('取消固定').click()
    await btn('详情',inspector).click()
    console.log('PASS exact step-to-video seeking')
  }
  await btn('暂停跟随').click()
  await btn('自动跟随').click()
  await btn('展开执行面板').click()
  await expect(inspector).not.toBeVisible()
  await btn('还原执行面板').click()
  await btn('收起执行面板').click()
  await expect(panel.locator('.timeline-row')).toHaveCount(0)
  await btn('打开执行面板').click()
  await expect(active).toContainText('核对状态码')
  await btn('日志').click()
  await expect(active).toContainText('403')
  await btn('运行报告').click()
  await btn('测试报告',panel).click()
  await expect(dialog).toContainText('每日回归 0')
  await page.keyboard.press('Escape')
  await btn('执行步骤').click()
  const tree=page.locator('.project-tree')
  await page.getByLabel('筛选运行状态').selectOption('failed')
  await expect(tree.locator('.case-row')).toHaveCount(1)
  await expect(tree).toContainText('登录验证')
  await page.getByLabel('筛选运行状态').selectOption('')
  await page.getByLabel('筛选用例类型').selectOption('ai')
  await expect(tree.locator('.case-row')).toHaveCount(1)
  await tree.locator('.case-link').click()
  await expect(inspector.locator('.inspector-case')).toContainText('创建订单')
  await page.getByLabel('筛选用例类型').selectOption('')
  await tree.locator('[data-case="b"] .case-link').click()
  await expect(inspector).toContainText('核对状态码')
  await btn('运行用例 登录验证').click()
  await expect(dialog).toContainText('登录验证')
  assert.deepEqual(await page.evaluate(()=>window.calls.findLast(([m])=>m==='PreviewRun')[1].caseIDs),['b'])
  await page.keyboard.press('Escape')
  await btn('运行项目组订单').click()
  await expect(dialog).toBeVisible()
  assert.deepEqual(await page.evaluate(()=>window.calls.findLast(([m])=>m==='PreviewRun')[1].caseIDs),['a'])
  await page.keyboard.press('Escape')
  await btn('折叠侧栏').click()
  await expect(btn('展开侧栏')).toBeVisible()
  await btn('展开侧栏').click()
  const divider=page.getByRole('separator',{name:'用例列表宽度'})
  await divider.focus()
  await page.keyboard.press('ArrowRight')
  await expect(divider).toHaveAttribute('aria-valuenow','280')
  await page.keyboard.press('ArrowLeft')
  await btn('专注编辑').click()
  await expect(tree).toBeHidden()
  await expect(panel).toBeHidden()
  await page.keyboard.press('Control+f')
  await expect(page.getByLabel('搜索用例')).toBeFocused()
  console.log('PASS run actions, filters, navigation, resizing, focus and keyboard')
  for(const width of [360,768,1280,1440,1920]){
    await page.setViewportSize({width,height:width===360?480:820})
    for(const theme of ['light','dark']){
      if(await page.locator('html').evaluate(el=>el.classList.contains('dark'))!==(theme==='dark'))await btn(theme==='dark'?'切换到深色':'切换到浅色').click()
      const key=width+'-'+theme
      if(width<=700){
        await pane('用例');await expect(tree).toBeVisible();await shot(key+'-cases')
        await pane('执行');await expect(active).toBeVisible();await shot(key+'-results')
        await active.click();await expect(inspector).toBeVisible()
      }else if(width<=1080){await pane('检查器')}
      await expect(inspector).toBeVisible()
      await shot(key+'-inspector')
      if(width<=1080)await pane('编辑')
      await expect(page.locator('.editor-panel')).toBeVisible()
      await shot(key+'-editor')
    }
  }
  console.log('PASS light and dark responsive matrix from 360 × 480 to 1920 px')
  await page.setViewportSize({width:1280,height:820})
  await btn('切换到浅色').click()
  await tab('运行环境')
  await expect(btn('安装 Chromium')).toBeEnabled()
  await shot('runtime-light')
  await btn('安装 Chromium').click()
  await expect(page.getByLabel('组件安装进度')).toHaveAttribute('value','34')
  await expect(btn('安装缺失组件')).toBeDisabled()
  await btn('取消安装').click()
  await expect(btn('重试')).toBeEnabled()
  await btn('重试').click()
  await expect(btn('取消安装')).toBeVisible()
  await page.evaluate(()=>{window.progress.status='failed';window.progress.error='网络中断'})
  await expect(page.locator('.install-progress')).toContainText('网络中断')
  await btn('重试').click()
  await expect(btn('取消安装')).toBeVisible()
  await page.setViewportSize({width:360,height:480})
  await shot('runtime-narrow')
  await page.evaluate(()=>{window.progress.status='done';window.progress.stage='已安装并验证'})
  await expect(page.locator('.install-progress')).toContainText('已安装并验证')
  await expect(btn('安装 Chromium')).toHaveCount(0)
  await expect(btn('本地自检')).toBeEnabled()
  await btn('本地自检').click()
  await expect(page.locator('.runtime-page')).toContainText('本地自检已完成')
  assert.deepEqual(errors,[])
  console.log('PASS opt-in installation, progress, cancel, error, retry and refreshed status')
}finally{await browser.close();await server.close()}
