'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { Button, useOverlayOpen } from '@cleartab/ui'
import { cn } from '@/lib/utils'
import styles from './mobile-sheet.module.css'

interface MobileSheetProps {
  /** Whether the sheet is shown. Children stay mounted while hidden so expensive
   * editors (Quill) aren't rebuilt on every open. */
  isOpen: boolean
  /** Header title, matching the other modals (Settings / Edit task …). */
  title?: string
  /** Close handler — renders the standard "Close" button in the header. */
  onClose?: () => void
  /** Extra header controls shown before Close (e.g. a delete menu). */
  headerActions?: React.ReactNode
  /** Suppress the sheet's own header (the content provides its own, e.g. notes).
   * onClose is still used for the click-outside backdrop. */
  hideHeader?: boolean
  children: React.ReactNode
  /** Extra class on the sheet container. */
  className?: string
  /** Class on the backdrop scrim, to tint it per-caller (sets the `--scrim-bg` /
   * `--scrim-blur` custom properties). */
  scrimClassName?: string
  /** Whether tapping the backdrop closes the sheet (e.g. only while nothing's been edited).
   *  When false the sheet nudges instead. The backdrop always blocks the page behind. */
  dismissible?: boolean
}

/**
 * A full-viewport modal for mobile styled to match the app's DockPanel modals
 * (#141416 card, rounded, bordered, title + Close header). It fills the screen
 * above the bottom nav dock ("full viewport minus navigation"), portaled to
 * <body> below the nav dock (z 100001) so the dock stays visible. Children stay
 * mounted while closed to keep editors warm.
 */
export function MobileSheet({
  isOpen,
  title,
  onClose,
  headerActions,
  hideHeader,
  children,
  className,
  scrimClassName,
  dismissible = true,
}: MobileSheetProps) {
  const [nudging, setNudging] = React.useState(false)
  const onScrimClick = React.useCallback(() => {
    if (dismissible) {
      onClose?.()
      return
    }
    setNudging(true)
    window.setTimeout(() => setNudging(false), 320)
  }, [dismissible, onClose])
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])
  // Raise the global overlay flag while open so popovers/tooltips spawned from
  // the sheet resolve to the overlay z-index band (see useOverlayOpen).
  useOverlayOpen(isOpen)

  if (!mounted || typeof document === 'undefined') return null

  const hasHeader = !hideHeader && !!(title || onClose || headerActions)

  return createPortal(
    <>
      {/* Backdrop wash behind the card. Clicking it (outside the card) closes. */}
      <div
        className={cn(styles.scrim, isOpen ? styles.scrimOpen : styles.scrimClosed, scrimClassName)}
        onClick={onScrimClick}
        aria-hidden
      />
      <div
        className={cn(styles.sheet, isOpen ? styles.open : styles.closed, nudging && styles.nudge, className)}
        aria-hidden={!isOpen}
        role="dialog"
        aria-modal={isOpen}
      >
      {hasHeader && (
        <div className={styles.header}>
          {title ? <h2 className={styles.title}>{title}</h2> : <span />}
          <div className={styles.headerActions}>
            {headerActions}
            {onClose && (
              <Button onClick={onClose} tooltipLabel="Close">
                <span>Close</span>
              </Button>
            )}
          </div>
        </div>
      )}
        <div className={styles.body}>{children}</div>
      </div>
    </>,
    document.body,
  )
}
