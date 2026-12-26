import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { duration } from '@/desktop'
import { cn } from '@/lib/utils'
import { CheckCircle2, CircleAlert, CircleDashed, CirclePause, Clock3, X, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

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
    <Tooltip>
      <TooltipTrigger
        render={<Button type="button" variant="ghost" size="icon" aria-label={label} disabled={disabled} onClick={onClick} />}
      >
        <Icon />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
export function Picker({
  label,
  options,
  value,
  onChange,
  disabled = false,
  icon: Icon,
  placeholder = '请选择',
  extra,
}: {
  label: string
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  icon?: LucideIcon
  placeholder?: string
  extra?: ReactNode
}) {
  return (
    <Select
      items={options}
      value={value || null}
      disabled={disabled}
      onValueChange={(v) => {
        if (v) onChange(v)
      }}
    >
      <SelectTrigger aria-label={label} className="picker">
        <SelectValue placeholder={placeholder}>
          {() => (
            <>
              {Icon && <Icon />}
              <span className="truncate">{options.find((o) => o.value === value)?.label ?? placeholder}</span>
              {extra}
            </>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="picker-menu">
        <SelectGroup>
          {options.map((o) => (
            <SelectItem value={o.value} key={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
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
  return (
    <Alert className="message" variant={error ? 'destructive' : 'default'}>
      {error ? <CircleAlert /> : <CheckCircle2 />}
      <AlertDescription>{children}</AlertDescription>
      {onClose && (
        <Button aria-label="关闭提示" size="icon-xs" variant="ghost" onClick={onClose}>
          <X />
        </Button>
      )}
    </Alert>
  )
}
export function Confirm({
  title,
  description,
  action = '删除',
  onClose,
  onConfirm,
}: {
  title: string
  description: string
  action?: string
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onClose()
              onConfirm()
            }}
          >
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
