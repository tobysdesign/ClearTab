'use client'

import * as React from 'react'
import { MoreVertIcon, CloseIcon } from '@/components/icons'
import styles from './action-button.module.css'

interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Which glyph the circular button shows. */
  variant?: 'more' | 'close'
  /** Force the pressed/active styling (e.g. while the menu it triggers is open). */
  active?: boolean
}

/**
 * The circular icon button from Figma (ActionBtn). A 42px bordered disc with
 * Normal / Hover / Pressed states shared by the "⋮ more" and "✕ close" glyphs.
 * Used on its own (close) or as a SimpleDropdown trigger (more) — pass `active`
 * to reflect the open menu as the pressed state.
 */
export const ActionButton = React.forwardRef<HTMLButtonElement, ActionButtonProps>(
  function ActionButton({ variant = 'more', active = false, className, ...props }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className={`${styles.btn} ${active ? styles.pressed : ''} ${className ?? ''}`.trim()}
        {...props}
      >
        {variant === 'close' ? <CloseIcon size={20} /> : <MoreVertIcon size={16} />}
      </button>
    )
  },
)
