import '@/styles/picker.css'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { PickerProps } from './shared'
export default function PickerMenu({
  label,
  options,
  value,
  onChange,
  disabled = false,
  icon: Icon,
  placeholder = '请选择',
  extra,
}: PickerProps) {
  return (
    <Select
      defaultOpen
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
