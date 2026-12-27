import { defaultTheme, palettes, setTheme, useTheme, type ThemePalette } from '@/lib/theme'
import '@/styles/appearance.css'
import { Check, Monitor, Moon, Palette, RotateCcw, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Segment } from './shared'
import { Button } from './ui/button'
import { Field, FieldGroup } from './ui/field'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group'

const modes = [
  { value: 'system', label: '跟随系统', icon: Monitor },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
]

const compact = matchMedia('(max-width: 620px)')
function watchLayout(notify: () => void) {
  compact.addEventListener('change', notify)
  return () => compact.removeEventListener('change', notify)
}

function Preview({ palette }: { palette: ThemePalette }) {
  return (
    <span className="palette-preview" data-palette={palette} aria-hidden="true">
      <svg viewBox="0 0 168 76" fill="none" focusable="false">
        <rect width="168" height="76" fill="var(--background)" />
        <path d="M0 0h43v76H0zM44 0h124v20H44z" fill="var(--card)" />
        <rect x="7" y="7" width="7" height="7" rx="2" fill="var(--primary)" />
        <path d="M19 10.5h15M53 10.5h31" stroke="var(--foreground)" strokeOpacity=".6" strokeWidth="3" strokeLinecap="round" />
        <rect x="5" y="22" width="33" height="10" rx="3" fill="var(--soft)" />
        <path d="M10 27h18" stroke="var(--primary)" strokeWidth="3" strokeLinecap="round" />
        <path d="M10 39h21M10 50h15M10 61h19" stroke="var(--shade)" strokeOpacity=".35" strokeWidth="3" strokeLinecap="round" />
        <rect x="135" y="6" width="25" height="9" rx="3" fill="var(--primary)" />
        <rect x="50" y="26" width="111" height="44" rx="4" fill="var(--card)" />
        <path
          d="M59 35h19M59 46h29M59 54h23M59 62h26"
          stroke="var(--subtle)"
          strokeOpacity=".42"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path d="M100 56l12-9 11 4 13-12 9 3 9-8v28h-54z" fill="var(--soft)" />
        <path
          d="M100 56l12-9 11 4 13-12 9 3 9-8"
          stroke="var(--primary)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

export function Appearance() {
  const { mode, palette, resolved, saved } = useTheme()
  const narrow = useSyncExternalStore(watchLayout, () => compact.matches)
  return (
    <section className="surface console-section appearance" aria-labelledby="appearance-title">
      <div className="console-heading">
        <h2 id="appearance-title">
          <Palette />
          外观
        </h2>
        <Button size="sm" variant="ghost" onClick={() => setTheme(defaultTheme)}>
          <RotateCcw data-icon="inline-start" />
          恢复默认
        </Button>
      </div>
      <FieldGroup className="gap-3">
        <Field orientation="horizontal" className="appearance-mode">
          <Segment
            label="明暗模式"
            options={modes}
            value={mode}
            onChange={(value) => {
              if (value === 'system' || value === 'light' || value === 'dark') setTheme({ mode: value })
            }}
          />
          <span className="console-hint" role="status">
            {mode === 'system' && (resolved === 'dark' ? '当前为深色' : '当前为浅色')}
          </span>
        </Field>
        <Field>
          <ToggleGroup
            aria-label="主题配色"
            className="palette-options"
            orientation={narrow ? 'vertical' : 'horizontal'}
            value={[palette]}
            onValueChange={([value]) => {
              const selected = palettes.find((item) => item.value === value)
              if (selected) setTheme({ palette: selected.value })
            }}
          >
            {palettes.map(({ label, value }) => (
              <ToggleGroupItem key={value} value={value} aria-label={label}>
                <Preview palette={value} />
                <span className="palette-label">
                  {label}
                  {palette === value && <Check aria-hidden="true" />}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </FieldGroup>
      <p className="console-hint" role="status">
        {saved ? '外观自动保存在本机，仅影响工作台。' : '无法保存外观，本次窗口内仍然有效。'}
      </p>
    </section>
  )
}
