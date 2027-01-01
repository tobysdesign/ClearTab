'use client'

import * as React from 'react'
import { MakePriorityIcon, PriorityIcon, RemoveIcon } from '@/components/icons'
import styles from './priority-pill.module.css'

interface PriorityPillProps {
  /** Whether priority is currently on. */
  active: boolean
  /** Toggle priority on/off. */
  onChange: (active: boolean) => void
  className?: string
}

/**
 * The "Priority" toggle pill (Figma TertToggle).
 *  Off: muted, dotted priority glyph → hover/press: bright, solid outline glyph.
 *  On:  indigo outline glyph → hover/press: red "−" (a click removes priority).
 */
export function PriorityPill({ active, onChange, className = '' }: PriorityPillProps) {
  const [hovered, setHovered] = React.useState(false)

  const removing = active && hovered
  const Icon = removing ? RemoveIcon : active || hovered ? PriorityIcon : MakePriorityIcon

  // State lives in data-state (readable + editable in DevTools): default | hover | active | remove.
  const state = removing ? 'remove' : active ? 'active' : hovered ? 'hover' : 'default'

  return (
    <button
      type="button"
      aria-pressed={active}
      className={`${styles.pill} ct-pill ct-pill--priority ${className}`.trim()}
      data-state={state}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => onChange(!active)}
    >
      <Icon size={20} className={styles.icon} />
      <span className={styles.label}>Priority</span>
    </button>
  )
}
