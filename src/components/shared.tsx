import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { duration } from '@/desktop'
import { cn } from '@/lib/utils'
import { ChevronDown, CheckCircle2, CircleAlert, CircleDashed, CirclePause, Clock3, X, type LucideIcon } from 'lucide-react'
import { ManageRuntime, runtimeError } from '@/lib/runtime'
import { lazy, Suspense, type ComponentProps, useContext, useEffect, useState, type ReactNode } from 'react'

const labels: Record<string, string> = {
  idle: '未运行',
  pending: '等待中',
  running: '运行中',
  stopping: '停止中',
  passed: '通过',
  failed: '失败',
  canceled: '已停止',
  interrupted: '已中断',
  skipped: '已跳过',
}
export function Status({ status = 'idle', compact = false }: { status?: string; compact?: boolean }) {
  const Icon =
    (
      {
        passed: CheckCircle2,
        failed: CircleAlert,
        canceled: CirclePause,
        skipped: CircleDashed,
        running: Spinner,
        stopping: Spinner,
        pending: Clock3,
      } as Record<string, React.ElementType>
    )[status] ?? CircleDashed
  return compact ? (
    <span className={cn('dot-state', status)} title={labels[status]} aria-label={labels[status]}>
      <Icon />
    </span>
  ) : (
    <Badge variant="secondary" className={cn('state-badge', status)}>
      <Icon />
      {labels[status]}
    </Badge>
  )
}
export function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <Button type="button" variant="ghost" size="icon" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon />
    </Button>
  )
}
export type PickerProps = {
  label: string
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  icon?: LucideIcon
  placeholder?: string
  extra?: ReactNode
}
const PickerMenu = lazy(() => import('./PickerMenu'))
// The button keeps its size and accessible name while the Base UI listbox
// loads. Once activated, Base UI manages keyboard selection and focus return.
export function Picker(props: PickerProps) {
  const [activated, setActivated] = useState(false)
  const { label, options, value, icon: Icon, disabled, extra, placeholder = '请选择' } = props
  const trigger = (
    <button
      type="button"
      role="combobox"
      aria-expanded="false"
      aria-haspopup="listbox"
      aria-label={label}
      className="picker picker-rest"
      data-slot="select-trigger"
      disabled={disabled}
      onClick={() => setActivated(true)}
      onKeyDown={(e) => {
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          e.preventDefault()
          setActivated(true)
        } else if (e.key.trim().length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
          const option = options.find((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()))
          if (option) props.onChange(option.value)
        }
      }}
    >
      <span data-slot="select-value">
        {Icon && <Icon />}
        <span className="truncate">{options.find((o) => o.value === value)?.label ?? placeholder}</span>
        {extra}
      </span>
      <ChevronDown />
    </button>
  )
  return activated ? (
    <Suspense fallback={trigger}>
      <PickerMenu {...props} />
    </Suspense>
  ) : (
    trigger
  )
}
export function Segment({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string
  value: string
  options: { value: string; label: string; icon?: LucideIcon; iconOnly?: boolean }[]
  onChange: (value: string) => void
  disabled?: boolean
}) {
  return (
    <ToggleGroup
      aria-label={label}
      spacing={1}
      className="segmented"
      value={[value]}
      disabled={disabled}
      onValueChange={(v) => {
        if (v[0]) onChange(String(v[0]))
      }}
    >
      {options.map(({ value, label, icon: Icon, iconOnly }) => (
        <ToggleGroupItem key={value} value={value} aria-label={label}>
          {Icon && <Icon data-icon="inline-start" />}
          {!iconOnly && label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
export function Message({ children, onClose, error = true }: { children: ReactNode; onClose?: () => void; error?: boolean }) {
  const manage = useContext(ManageRuntime)
  return (
    <Alert className="message" variant={error ? 'destructive' : 'default'}>
      {error ? <CircleAlert /> : <CheckCircle2 />}
      <AlertDescription>
        {children}
        {manage && typeof children === 'string' && runtimeError(children) && (
          <Button size="xs" variant="outline" onClick={manage}>
            管理运行环境
          </Button>
        )}
      </AlertDescription>
      {onClose && (
        <Button aria-label="关闭提示" size="icon-xs" variant="ghost" onClick={onClose}>
          <X />
        </Button>
      )}
    </Alert>
  )
}
const Confirmation = lazy(() => import('./Confirmation'))
export function Confirm(props: ComponentProps<typeof Confirmation>) {
  return (
    <Suspense fallback={null}>
      <Confirmation {...props} />
    </Suspense>
  )
}
export function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  return <span>{duration(now - start)}</span>
}
