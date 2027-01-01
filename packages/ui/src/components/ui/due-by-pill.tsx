'use client'

import * as React from 'react'
import { startOfDay } from '@/lib/date-utils'
import {
  CalendarAddOnIcon,
  CalendarMonthIcon,
  EventIcon,
  DateRangeIcon,
  MoreVertIcon,
} from '@/components/icons'
import { Calendar as CalendarComponent } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SimpleDropdown, SimpleDropdownItem } from './simple-dropdown'
import styles from './due-by-pill.module.css'

interface DueByPillProps {
  date?: Date | null
  onSelect: (date: Date | undefined) => void
  /** Label for the empty state (Figma uses "Due by"; compact sheets use "Due"). */
  emptyLabel?: string
  className?: string
}

type DueVariant = 'today' | 'tomorrow' | 'days' | 'date'

/** Relative label + which calendar glyph to show (Figma SelectPicker). */
export function describeDue(date: Date, now = new Date()): { label: string; variant: DueVariant } {
  const diff = Math.round(
    (startOfDay(date).getTime() - startOfDay(now).getTime()) / 86400000,
  )
  if (diff === 0) return { label: 'Today', variant: 'today' }
  if (diff === 1) return { label: 'Tomorrow', variant: 'tomorrow' }
  if (diff >= 2 && diff <= 6) return { label: `${diff} days`, variant: 'days' }
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const yy = String(date.getFullYear()).slice(-2)
  return { label: `${dd}/${mm}/${yy}`, variant: 'date' }
}

const VARIANT_ICON = {
  today: EventIcon,
  tomorrow: EventIcon,
  days: DateRangeIcon,
  date: CalendarMonthIcon,
}

/** Reports a SimpleDropdown's open state up (its trigger render fn is the only signal). */
function OpenReporter({ open, onChange }: { open: boolean; onChange: (open: boolean) => void }) {
  React.useEffect(() => onChange(open), [open, onChange])
  return null
}

/**
 * The "Due by" picker pill (Figma SelectPicker).
 *  No date: "Due by" opens a calendar.
 *  Date set: a green relative label (Today / Tomorrow / 5 days / 30/12/26). Hovering it (or
 *  tapping on touch) splits it into "Edit" (re-open the calendar) and "⋮" (Clear due date).
 */
export function DueByPill({ date, onSelect, emptyLabel = 'Due by', className = '' }: DueByPillProps) {
  const [calendarOpen, setCalendarOpen] = React.useState(false)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [hovered, setHovered] = React.useState(false)
  const [revealed, setRevealed] = React.useState(false) // touch: tap to show Edit | ⋮

  const handleSelect = (selected: Date | undefined) => {
    onSelect(selected)
    setCalendarOpen(false)
    setRevealed(false)
  }

  const calendar = (
    <PopoverContent className={styles.calendarPopover} align="start">
      <CalendarComponent mode="single" selected={date ?? undefined} onSelect={handleSelect} initialFocus />
    </PopoverContent>
  )

  if (!date) {
    return (
      <Popover open={calendarOpen} onOpenChange={setCalendarOpen} modal>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={`${styles.pill} ct-pill ct-pill--due ${className}`.trim()}
            data-state={calendarOpen ? 'open' : 'empty'}
          >
            <CalendarAddOnIcon size={20} className={styles.icon} />
            <span className={styles.label}>{emptyLabel}</span>
          </button>
        </PopoverTrigger>
        {calendar}
      </Popover>
    )
  }

  const { label, variant } = describeDue(date)
  const Icon = VARIANT_ICON[variant]
  const split = hovered || revealed || calendarOpen || menuOpen

  return (
    <span
      className={`${styles.dueWrap} ${className}`.trim()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false)
        setRevealed(false)
      }}
    >
      {/* The label pill sizes the slot, so swapping to Edit | ⋮ never shifts the row. */}
      <button
        type="button"
        className={`${styles.pill} ct-pill ct-pill--due ${split ? styles.hiddenKeepSpace : ''}`.trim()}
        data-state="set"
        onClick={() => setRevealed(true)}
        aria-label={`Due ${label}. Edit or clear the due date`}
        tabIndex={split ? -1 : 0}
      >
        <Icon size={20} className={styles.icon} />
        <span className={styles.label}>{label}</span>
      </button>

      {split && (
        <span className={styles.split}>
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen} modal>
            <PopoverTrigger asChild>
              <button type="button" className={`${styles.splitEdit} ${calendarOpen ? styles.splitOn : ''}`}>
                Edit
              </button>
            </PopoverTrigger>
            {calendar}
          </Popover>
          <SimpleDropdown
            align="left"
            trigger={(open) => (
              <>
                <OpenReporter open={open} onChange={setMenuOpen} />
                <button
                  type="button"
                  aria-label="Due date actions"
                  className={`${styles.splitMore} ${open ? styles.splitOn : ''}`}
                >
                  <MoreVertIcon size={14} />
                </button>
              </>
            )}
          >
            <SimpleDropdownItem variant="danger" onClick={() => handleSelect(undefined)}>
              Clear due date
            </SimpleDropdownItem>
          </SimpleDropdown>
        </span>
      )}
    </span>
  )
}
