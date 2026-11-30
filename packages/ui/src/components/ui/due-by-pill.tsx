'use client'

import * as React from 'react'
import { format, startOfDay } from '@/lib/date-utils'
import {
  CalendarAddOnIcon,
  EventIcon,
  EventUpcomingIcon,
  DateRangeIcon,
  RemoveIcon,
} from '@/components/icons'
import { Calendar as CalendarComponent } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import styles from './due-by-pill.module.css'

interface DueByPillProps {
  date?: Date | null
  onSelect: (date: Date | undefined) => void
  className?: string
}

type DueVariant = 'today' | 'tomorrow' | 'days' | 'date'

/** Relative label + which contextual calendar glyph to show (matches Figma). */
function describeDue(date: Date): { label: string; variant: DueVariant } {
  const diff = Math.round(
    (startOfDay(date).getTime() - startOfDay(new Date()).getTime()) / 86400000,
  )
  if (diff === 0) return { label: 'Due Today', variant: 'today' }
  if (diff === 1) return { label: 'Due Tomorrow', variant: 'tomorrow' }
  if (diff >= 2 && diff <= 6) return { label: `Due in ${diff} days`, variant: 'days' }
  return { label: `Due ${format(date, 'dd/MM/yy')}`, variant: 'date' }
}

const VARIANT_ICON = {
  today: EventIcon,
  tomorrow: EventIcon,
  days: DateRangeIcon,
  date: EventUpcomingIcon,
}

/**
 * The "Due by" picker pill (Figma SelectPicker). With no date it opens a calendar
 * popover to pick one. With a date it shows a green pill with a relative label;
 * hovering it turns red with a minus icon, and clicking clears the date.
 */
export function DueByPill({ date, onSelect, className = '' }: DueByPillProps) {
  const [open, setOpen] = React.useState(false)
  const [hovered, setHovered] = React.useState(false)

  const handleSelect = (selected: Date | undefined) => {
    onSelect(selected)
    setOpen(false)
  }

  // Active (date set): green pill, or red remove affordance on hover.
  if (date) {
    const { label, variant } = describeDue(date)
    const Icon = hovered ? RemoveIcon : VARIANT_ICON[variant]
    return (
      <button
        type="button"
        className={`${styles.pill} ${hovered ? styles.remove : styles.active} ${className}`.trim()}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={() => onSelect(undefined)}
        title="Remove due date"
      >
        <Icon size={18} className={styles.icon} />
        <span className={styles.label}>{label}</span>
      </button>
    )
  }

  // Empty: open the calendar to pick a date.
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`${styles.pill} ${open ? styles.selected : styles.empty} ${className}`.trim()}
        >
          <CalendarAddOnIcon size={18} className={styles.icon} />
          <span className={styles.label}>Due by</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className={styles.calendarPopover} align="start">
        <CalendarComponent mode="single" selected={date ?? undefined} onSelect={handleSelect} initialFocus />
      </PopoverContent>
    </Popover>
  )
}
