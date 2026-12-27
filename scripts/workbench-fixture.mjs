// Match the desktop's http.ServeContent responses. A plain 200 response to
// a byte request can leave Chromium playing from zero with no seekable range.
export function serveRecording(page, data) {
  return page.route('**/fixture.webm*', (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1
    return route.fulfill({
      status: range ? 206 : 200,
      headers: {
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + data.length } : {}),
      },
      body: data.subarray(start, end + 1),
      contentType: 'video/webm',
    })
  })
}

export const seed = {
  selected: 'env',
  providers: [],
  projects: [
    { id: 'p', name: '订单', parentID: '' },
    { id: 'q', name: '权限', parentID: '' },
  ],
  cases: [
    {
      id: 'a',
      projectID: 'p',
      name: '创建订单',
      url: 'https://dev.example.com/order%2Fdetail?id=123&id=4#form',
      mode: 'ai',
      steps: '选择一个商品',
      expected: '创建成功',
      yaml: '',
      script: '',
      egoScript: '',
    },
    {
      id: 'b',
      projectID: 'q',
      name: '登录验证',
      url: 'https://auth.example.com/',
      mode: 'script',
      steps: '',
      expected: '',
      script: 'await expect(page).toHaveTitle("Login")',
      egoScript: '',
      yaml: '',
    },
  ],
}
export function mockDesktop(workspace) {
  const stamp = 1700000000000
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    id: 'run-' + i,
    started: stamp - i * 100000,
    browser: 'headless',
    headless: true,
    model: 'fixture',
    duration: 15000,
    workers: 1,
    environmentName: '测试环境',
    suiteName: '每日回归 ' + i,
    status: i ? 'passed' : 'failed',
    cases: workspace.cases.map((c, j) => ({
      ...c,
      status: j === 1 && !i ? 'failed' : 'passed',
      origin: new URL(c.url).origin,
      duration: 3000,
      version: 'case1',
      error: j === 1 && !i ? 'Expected 200, received 403' : '',
      screenshot: true,
      steps: [],
      video: !i && j === 1 ? 'webm' : '',
      videoStarted: stamp,
      failedStep: !i && j === 1 ? 2 : undefined,
    })),
  }))
  window.calls = []
  window.fakeCall = (method, p) => {
    window.calls.push([method, p])
    switch (method) {
      case 'CheckAppUpdate':
        return { current: '1.0.0', status: 'current', progress: 0 }
      case 'Library':
        return workspace
      case 'Environment':
        return { ready: true, name: 'fixture' }
      case 'InitializeLimit':
        return
      case 'BoardChanges':
        return p
          ? { version: '1' }
          : { version: '1', board: { active: [], revision: 1, limit: 4, used: 0, pending: 0, connections: 1 } }
      case 'RuntimeStatus':
        return { components: [], external: false, install: {} }
      case 'Board':
        return { active: [], revision: 1, limit: 4, used: 0, pending: 0, connections: 1 }
      case 'HistoryPage': {
        const rows = p.baselineFor ? entries.filter((r) => r.id !== p.baselineFor) : entries
        const offset =
          Math.floor(
            Math.max(
              p.offset,
              rows.findIndex((r) => r.id === p.anchor),
            ) / 30,
          ) * 30
        return { rows: rows.slice(offset, offset + 30), limit: 30, offset, total: rows.length }
      }
      case 'RecentResults':
        return { cases: [], suites: [entries[0]], latestID: entries[0].id }
      case 'RunDetail': {
        const r = structuredClone(entries.find((x) => x.id === p))
        r.cases[1].steps = [
          { at: stamp, status: 'passed', text: '打开页面' },
          { at: stamp + 8000, duration: 2000, status: r.cases[1].status, text: '核对状态码' },
          { at: stamp + 10500, status: 'passed', text: '保存截图' },
        ]
        return r
      }
      case 'Diagnose':
        return entries
          .find((r) => r.id === p)
          .cases.map((c, i) => ({
            caseId: c.id,
            name: c.name,
            status: c.status,
            change: i ? '新增失败' : '恢复通过',
            version: 'case1',
            previousId: 'run-99',
            lastPassedId: 'run-99',
            lastPassedAt: stamp - 9900000,
            duration: 3000,
            delta: 50,
            failure: i ? '断言' : '',
            advice: '检查预期',
          }))
      case 'Screenshot':
        return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
      case 'MediaURL':
        return location.origin + '/fixture.webm'
      case 'PreviewRun':
        return {
          cases: [
            {
              id: 'b',
              name: '登录验证',
              mode: 'script',
              url: 'https://test.example.com/path',
              source: 'https://dev.example.com',
              changed: true,
            },
          ],
          environment: '测试环境',
          previousModel: 'prior',
          model: 'fixture',
          workers: 1,
          browser: 'headless',
          unmapped: [],
          previewKey: 'key',
        }
      case 'Insights':
        return {
          rows: [
            {
              name: '创建订单',
              executions: 3,
              failed: 1,
              switches: 2,
              tokens: 300,
              metered: 2,
              duration: 4000,
              replans: 1,
              lastAt: stamp,
              runID: 'run-0',
              caseID: 'a',
            },
          ],
          total: 1,
          offset: 0,
          limit: 30,
          summary: { executions: 3, tokens: 300, metered: 2, duration: 4000, replans: 1 },
        }
      case 'SuggestRepair':
        return {
          case: workspace.cases[1],
          baseVersion: 'v',
          field: 'Playwright 脚本',
          browser: 'headless',
          advice: '请核对业务预期',
          earlier: 'await page.title()',
          changed: false,
        }
      case 'PreviewBackup':
        return {
          group: '备份恢复',
          projects: 1,
          cases: 3,
          steps: 2,
          suites: 1,
          environments: 2,
          missing: 1,
          settings: { workers: 2, video: 'all' },
          previewKey: 'k',
        }
      case 'VideoUsage':
        return { files: 1, eligible: 1, bytes: 2048, reclaimable: 2048 }
      default:
        throw Error('Unexpected call ' + method)
    }
  }
}
