import type { NetworkMock, PageChecks } from '@/mygo'
import { Plus, Trash2 } from 'lucide-react'
import { IconButton, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'

export function PageCheckEditor({
  value = {},
  onChange,
}: {
  value?: PageChecks | undefined
  onChange: (next: PageChecks) => void
}) {
  const mocks = value.mocks ?? [],
    visual = value.visual
  function update(i: number, patch: Partial<NetworkMock>) {
    onChange({ ...value, mocks: mocks.map((m, n) => (n === i ? { ...m, ...patch } : m)) })
  }
  return (
    <details className="suite-options">
      <summary>
        页面检查和网络模拟 · {mocks.length + Number(!!visual) + Number(!!value.accessibility) + Number(!!value.evidence)} 项
      </summary>
      <div className="console-actions">
        <label>
          <Checkbox checked={!!value.evidence} onCheckedChange={(evidence) => onChange({ ...value, evidence })} />
          错误统计
        </label>
        <label>
          <Checkbox checked={!!value.accessibility} onCheckedChange={(accessibility) => onChange({ ...value, accessibility })} />
          基础可访问性
        </label>
        <label>
          <Checkbox
            checked={!!visual}
            onCheckedChange={(checked) => {
              const next = { ...value }
              if (checked) next.visual = { tolerance: 12, pixels: 0, percent: 0 }
              else delete next.visual
              onChange(next)
            }}
          />
          自动视觉回归
        </label>
      </div>
      {value.evidence && <p className="console-hint">记录控制台错误、未捕获异常和网络失败次数，保留结束时截图。登录过程除外。</p>}
      {value.accessibility && (
        <p className="console-hint">在最后一个页面初查表单标签、按钮名称、键盘焦点和纯色背景文字对比度。发现异常将标记失败。</p>
      )}
      {visual && (
        <>
          <div className="console-actions">
            <label>
              通道容差
              <Input
                type="number"
                min={0}
                max={255}
                value={visual.tolerance}
                onChange={(e) => onChange({ ...value, visual: { ...visual, tolerance: Number(e.target.value) } })}
              />
            </label>
            <label>
              允许像素数
              <Input
                type="number"
                min={0}
                value={visual.pixels}
                onChange={(e) => onChange({ ...value, visual: { ...visual, pixels: Number(e.target.value), percent: 0 } })}
              />
            </label>
            <label>
              或差异比例 %
              <Input
                type="number"
                min={0}
                step="0.01"
                max={100}
                value={visual.percent}
                onChange={(e) => onChange({ ...value, visual: { ...visual, percent: Number(e.target.value), pixels: 0 } })}
              />
            </label>
          </div>
          <label className="preset-field">
            动态区域遮罩 · 每行一个 CSS 选择器
            <Textarea
              value={(visual.masks ?? []).join('\n')}
              placeholder=".live-clock"
              onChange={(e) => onChange({ ...value, visual: { ...visual, masks: e.target.value.split('\n') } })}
            />
          </label>
          <p className="console-hint">
            未命中遮罩会导致失败。首次运行需在报告中批准截图，后续差异超过限额可查看差异图。遮罩仅应用到最终截图。
          </p>
        </>
      )}
      <div className="console-heading">
        <strong>网络模拟</strong>
        <Button
          variant="outline"
          size="xs"
          disabled={mocks.length >= 20}
          onClick={() =>
            onChange({ ...value, mocks: [...mocks, { method: 'GET', path: '/api/items', status: 200, delay: 0, body: '[]' }] })
          }
        >
          <Plus />
          添加规则
        </Button>
      </div>
      {!!mocks.length && (
        <p className="console-hint">
          仅匹配入口同站的 fetch 和 XHR 请求，忽略查询参数。状态填 0
          模拟超时。每条规则必须命中，其他请求照常发送。模拟批次不生成真实调用动线，禁止填写密钥。
        </p>
      )}
      {mocks.map((m, i) => (
        <div className="mock-rule" key={i}>
          <div className="console-actions">
            <Picker
              label={'模拟方法 ' + (i + 1)}
              value={m.method}
              options={['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'].map((value) => ({ value, label: value }))}
              onChange={(method) => update(i, { method, ...(method === 'HEAD' ? { body: '' } : {}) })}
            />
            <Input aria-label={'同站路径 ' + (i + 1)} value={m.path} onChange={(e) => update(i, { path: e.target.value })} />
            <label>
              状态
              <Input
                type="number"
                min={0}
                max={599}
                value={m.status}
                onChange={(e) => {
                  const status = Number(e.target.value)
                  update(i, { status, ...(!status || status === 204 ? { body: '' } : {}) })
                }}
              />
            </label>
            <label>
              延迟 ms
              <Input
                type="number"
                min={0}
                max={30000}
                value={m.delay}
                onChange={(e) => update(i, { delay: Number(e.target.value) })}
              />
            </label>
            <IconButton
              label={'移除模拟规则 ' + (i + 1)}
              icon={Trash2}
              onClick={() => onChange({ ...value, mocks: mocks.filter((_, n) => n !== i) })}
            />
          </div>
          {!!m.status && m.status !== 204 && m.method !== 'HEAD' && (
            <Textarea
              aria-label={'模拟 JSON 响应 ' + (i + 1)}
              spellCheck={false}
              value={m.body}
              onChange={(e) => update(i, { body: e.target.value })}
            />
          )}
        </div>
      ))}
    </details>
  )
}
