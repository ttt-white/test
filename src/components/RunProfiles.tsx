import type { RunProfile, Suite } from '@/mygo'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { IconButton, Picker } from './shared'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'

const devices = [
  { value: '1920x1080', label: '桌面 1920 × 1080' },
  { value: '390x844', label: '手机 390 × 844' },
  { value: '1024x768', label: '平板 1024 × 768' },
  { value: 'custom', label: '自定义尺寸' },
]
const engines: [string, string][] = [
  ['chromium', 'Chromium'],
  ['firefox', 'Firefox'],
  ['webkit', 'WebKit'],
]
const colors: [string, string][] = [
  ['light', '浅色'],
  ['dark', '深色'],
]
function key(p: RunProfile) {
  return [p.engine, p.width, p.height, p.color].join('/')
}
function name(p: RunProfile) {
  return [engines.find((e) => e[0] === p.engine)?.[1], p.width + ' × ' + p.height, p.color === 'light' ? '浅色' : '深色'].join(
    ' ',
  )
}
export function RunProfiles({ suite, onChange }: { suite: Suite; onChange: (patch: Partial<Suite>) => void }) {
  const [size, setSize] = useState('1920x1080')
  const [custom, setCustom] = useState(['1280', '720'])
  const [chosen, setChosen] = useState(['chromium', 'light', 'dark'])
  const profiles = suite.profiles ?? []
  const [width = 0, height = 0] = (size === 'custom' ? custom : size.split('x')).map(Number)
  const valid = [width, height].every((n) => Number.isInteger(n) && n >= 240 && n <= 4096)
  const candidates = engines
    .filter(([e]) => chosen.includes(e))
    .flatMap(([engine]) => colors.filter(([c]) => chosen.includes(c)).map(([color]) => ({ engine, width, height, color })))
    .filter((p) => !profiles.some((item) => key(item) === key(p)))
  return (
    <details className="suite-options">
      <summary>执行配置 · {profiles.length ? profiles.length + ' 组' : '默认浏览器视口'}</summary>
      <p className="console-hint">
        每个数据行按各配置分别执行。手机和平板仅改变视口。Firefox 和 WebKit 需安装对应引擎，适用于未绑定网站账号的 Playwright
        脚本。
      </p>
      <div className="console-actions">
        <Picker label="设备视口" value={size} options={devices} onChange={setSize} />
        {size === 'custom' &&
          custom.map((v, i) => (
            <Input
              type="number"
              key={i}
              aria-label={i ? '视口高度' : '视口宽度'}
              min={240}
              max={4096}
              value={v}
              onChange={(e) => setCustom(custom.map((s, j) => (i === j ? e.target.value : s)))}
            />
          ))}
      </div>
      <div className="console-actions">
        {[...engines, ...colors].map(([value, label]) => (
          <label key={value}>
            <Checkbox
              checked={chosen.includes(value)}
              onCheckedChange={(on) => setChosen(on ? [...chosen, value] : chosen.filter((x) => x !== value))}
            />
            {label}
          </label>
        ))}
        <Button
          size="sm"
          variant="outline"
          disabled={!valid || !candidates.length || profiles.length + candidates.length > 36}
          onClick={() => onChange({ profiles: [...profiles, ...candidates] })}
        >
          <Plus />
          添加 {candidates.length} 组
        </Button>
      </div>
      {!valid && <p className="console-negative">宽高应为 240 到 4096 之间的整数。</p>}
      <div className="console-actions">
        {profiles.map((p) => (
          <span className="suite-profile" key={key(p)}>
            {name(p)}
            <IconButton
              label={'移除 ' + name(p)}
              icon={X}
              onClick={() => onChange({ profiles: profiles.filter((item) => item !== p) })}
            />
          </span>
        ))}
      </div>
    </details>
  )
}
