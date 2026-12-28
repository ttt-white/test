import { readReplanning, type ReplanningInput } from '@/lib/replanning'
import { useId } from 'react'
import { Segment } from './shared'
import { Field, FieldError, FieldTitle } from './ui/field'
import { Input } from './ui/input'

interface Props {
  value: ReplanningInput
  onChange: (input: ReplanningInput) => void
  disabled: boolean
  trial?: boolean
}

export function ReplanningField({ value, onChange, disabled, trial }: Props) {
  const error = useId()
  const invalid = readReplanning(value) === null
  const label = 'Midscene 重新规划上限'
  return (
    <Field data-disabled={disabled} data-invalid={invalid}>
      <FieldTitle>{label}</FieldTitle>
      <div className="flex flex-wrap items-center gap-2">
        <Segment
          label={label}
          value={value.mode}
          disabled={disabled}
          onChange={(mode) => onChange({ ...value, mode })}
          options={[
            { value: 'auto', label: trial ? '跟随设置' : '自动' },
            { value: 'unlimited', label: '不限轮次' },
            { value: 'custom', label: '自定义' },
          ]}
        />
        {value.mode === 'custom' && (
          <div className="flex min-w-24 max-w-44 flex-1 items-center gap-1">
            <Input
              aria-label="每步重新规划轮数"
              inputMode="numeric"
              aria-invalid={invalid}
              aria-describedby={invalid ? error : undefined}
              placeholder="如 50"
              disabled={disabled}
              value={value.rounds}
              onChange={(event) => onChange({ ...value, rounds: event.target.value })}
            />
            <span>轮</span>
          </div>
        )}
      </div>
      {invalid && <FieldError id={error}>请填写正整数，或选择「不限轮次」。</FieldError>}
    </Field>
  )
}
