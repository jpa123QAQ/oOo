import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Clock3, X } from 'lucide-react'
import { Popover } from 'radix-ui'
import './LocalDateField.scss'

type Props = {
  label: string
  value: string
  onChange: (value: string) => void
  precision?: 'date' | 'minute' | 'second'
  disabled?: boolean
  required?: boolean
  id?: string
  className?: string
}

const pad = (n: number) => String(n).padStart(2, '0')
const dayKey = (d: Date) => [String(d.getFullYear()).padStart(4, '0'), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
const localTime = (d: Date, seconds: boolean) => d.toTimeString().slice(0, seconds ? 8 : 5)
const week = ['一', '二', '三', '四', '五', '六', '日']

// Calendar arithmetic uses local noon so a selected day never shifts with UTC or a DST boundary.
function localDay(year: number, month: number, day: number) {
  const date = new Date(0)
  date.setHours(12, 0, 0, 0)
  date.setFullYear(year, month, day)
  return date
}

function CalendarPanel({ value, label, precision, required, onChange }: Props) {
  const timed = precision !== 'date'
  const seconds = precision === 'second'
  const initial = new Date(value.split('T')[0] + 'T12:00:00')
  const today = new Date()
  const [cursor, setCursor] = useState(() => Number.isFinite(initial.getTime()) ? initial : today)
  const [selected, setSelected] = useState(dayKey(cursor))
  const [time, setTime] = useState(() => value.split('T')[1] || localTime(today, seconds))
  const grid = useRef<HTMLDivElement>(null)
  const focusDay = useRef(false)
  const year = cursor.getFullYear(), month = cursor.getMonth()
  const start = (localDay(year, month, 1).getDay() + 6) % 7
  const last = localDay(year, month + 1, 0).getDate()
  const stepMonth = (step: number) => {
    const day = Math.min(cursor.getDate(), localDay(year, month + step + 1, 0).getDate())
    return localDay(year, month + step, day)
  }
  useLayoutEffect(() => {
    if (focusDay.current) grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
    focusDay.current = false
  }, [cursor])

  const move = (event: KeyboardEvent) => {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    let next: Date
    if (event.key in offsets) next = localDay(year, month, cursor.getDate() + offsets[event.key])
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      next = stepMonth((event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1))
    } else if (event.key === 'Home' || event.key === 'End') {
      next = localDay(year, month, event.key === 'Home' ? 1 : last)
    } else return
    event.preventDefault()
    if (next.getFullYear() < 1 || next.getFullYear() > 9999) return
    focusDay.current = true
    setCursor(next)
  }

  return <>
    <div className="ld-month">
      <button type="button" aria-label="上一年" disabled={year === 1} onClick={() => setCursor(stepMonth(-12))}><ChevronsLeft size={16}/></button>
      <button type="button" aria-label="上个月" disabled={year === 1 && month === 0} onClick={() => setCursor(stepMonth(-1))}><ChevronLeft size={16}/></button>
      <strong aria-live="polite">{year} 年 {month + 1} 月</strong>
      <button type="button" aria-label="下个月" disabled={year === 9999 && month === 11} onClick={() => setCursor(stepMonth(1))}><ChevronRight size={16}/></button>
      <button type="button" aria-label="下一年" disabled={year === 9999} onClick={() => setCursor(stepMonth(12))}><ChevronsRight size={16}/></button>
    </div>
    <div className="ld-days" ref={grid} onKeyDown={move}>
      {week.map(name => <span key={name}>{name}</span>)}
      {Array.from({ length: last }, (_, i) => {
        const key = dayKey(localDay(year, month, i + 1))
        return <button type="button" key={key} style={i === 0 ? { gridColumnStart: start + 1 } : undefined}
          aria-label={key} tabIndex={cursor.getDate() === i + 1 ? 0 : -1}
          aria-current={key === dayKey(today) ? 'date' : undefined} aria-pressed={key === selected}
          onClick={() => {
            if (!timed) return onChange(key)
            setSelected(key)
            setCursor(localDay(year, month, i + 1))
          }}>{i + 1}</button>
      })}
    </div>
    {timed && <label className="ld-time"><Clock3 size={15}/><span>{selected.replace(/-/g, ' / ')}</span>
      <input aria-label={label + '的时刻'} type="time" step={seconds ? 1 : 60} value={time}
        onKeyDown={event => {
          if (event.key === 'Enter' && time) { event.preventDefault(); onChange(selected + 'T' + time) }
        }} onChange={event => setTime(event.target.value)}/>
    </label>}
    <div className="ld-footer">
      {!required && <button type="button" onClick={() => onChange('')}>清空</button>}
      <button type="button" onClick={() => {
        const now = new Date()
        if (!timed) return onChange(dayKey(now))
        setSelected(dayKey(now)); setCursor(now); setTime(localTime(now, seconds))
      }}>{timed ? '此刻' : '今天'}</button>
      {timed ? <button type="button" className="ld-apply" disabled={!time} onClick={() => onChange(selected + 'T' + time)}>确定</button>
        : <Popover.Close aria-label="关闭日历"><X size={15}/></Popover.Close>}
    </div>
  </>
}

// Keep the editable native segments (including seconds), replace only the system calendar flyout.
export default function LocalDateField(props: Props) {
  const { id, label, value, onChange, disabled, required, precision = 'date', className = '' } = props
  const [open, setOpen] = useState(false)
  const timed = precision !== 'date'
  return <Popover.Root open={open && !disabled} onOpenChange={setOpen} modal>
    <Popover.Anchor asChild>
      <div className={'local-date-field ' + className} data-timed={timed}>
        <input id={id} type={timed ? 'datetime-local' : 'date'} value={value} aria-label={label}
          step={precision === 'second' ? 1 : undefined} disabled={disabled} required={required}
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'F4' || (event.altKey && event.key === 'ArrowDown')) {
              event.preventDefault()
              setOpen(true)
            }
          }}/>
        {!value && !required && <span aria-hidden="true" className="ld-placeholder">{timed ? '选择日期和时间' : label}</span>}
        <Popover.Trigger type="button" className="ld-trigger" disabled={disabled} aria-label={'选择' + label} title={'选择' + label}>
          <CalendarDays size={16} strokeWidth={1.7}/>
        </Popover.Trigger>
      </div>
    </Popover.Anchor>
    <Popover.Portal>
      <Popover.Content className="local-date-panel" align="end" sideOffset={6} collisionPadding={10}
        aria-label={'选择' + label} onKeyDown={event => event.stopPropagation()}
        onOpenAutoFocus={event => {
          event.preventDefault()
          const panel = event.target as HTMLElement
          panel.querySelector<HTMLButtonElement>('.ld-days [tabindex="0"]')?.focus({preventScroll: true})
        }}>
        <CalendarPanel {...props} precision={precision} onChange={next => { onChange(next); setOpen(false) }}/>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}
