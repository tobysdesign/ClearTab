'use client'

import * as React from 'react'
import { AddIcon, LabelImportantIcon, RemoveIcon } from '@/components/icons'
import styles from './priority-pill.module.css'

interface PriorityPillProps {
  /** Whether priority is currently on. */
  active: boolean
  /** Toggle priority on/off. */
  onChange: (active: boolean) => void
  className?: string
}

/**
 * The "Priority" toggle pill (Figma SelectToggle). Off shows a muted "+ Priority";
 * hovering brightens it. On shows an indigo "⟩ Priority"; hovering an active pill
 * turns it red with a minus icon to signal that a click removes priority.
 */
export function PriorityPill({ active, onChange, className = '' }: PriorityPillProps) {
  const [hovered, setHovered] = React.useState(false)

  // Hovering an active pill previews the remove (red) state.
  const removing = active && hovered
  const Icon = removing ? RemoveIcon : active ? LabelImportantIcon : AddIcon

  const stateClass = removing
    ? styles.remove
    : active
      ? styles.active
      : hovered
        ? styles.hover
        : ''

  return (
    <button
      type="button"
      aria-pressed={active}
      className={`${styles.pill} ${stateClass} ${className}`.trim()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => onChange(!active)}
    >
      <Icon size={18} className={styles.icon} />
      <span className={styles.label}>Priority</span>
    </button>
  )
}
