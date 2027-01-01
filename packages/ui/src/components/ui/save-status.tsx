'use client'

import * as React from 'react'
import { CheckIcon } from '@/components/icons'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'
import {
  getLastSavedAt,
  getSaveState,
  retryNow,
  subscribeSaveStatus,
  type OutboxKind,
  type SaveState,
} from '@/lib/save-outbox'
import styles from './save-status.module.css'

interface SaveStatusProps {
  kind: OutboxKind
  id: string | null | undefined
  /**
   * 'chip' (default): only appears while something is happening (saving / saved / problem).
   * 'helper': a permanent line under a form ("Changes save automatically") that becomes the status.
   */
  mode?: 'chip' | 'helper'
  /** Only render for problems (Couldn't save / Offline) — pair with a quiet <SaveIndicator>. */
  problemsOnly?: boolean
  /** Style-guide / preview only: show this state instead of the live one. */
  previewState?: SaveState
  className?: string
}

/** Live save state of one note/task, from the save outbox (lib/save-outbox.ts). */
export function useSaveState(kind: OutboxKind, id: string | null | undefined): SaveState {
  return React.useSyncExternalStore(
    subscribeSaveStatus,
    () => getSaveState(kind, id),
    () => 'idle',
  )
}

const COPY: Record<Exclude<SaveState, 'idle'>, string> = {
  saving: 'Saving…',
  saved: 'Saved',
  error: "Couldn't save",
  offline: "Offline · will save when you're back",
}

/**
 * "Saving… → Saved ✓" — and, honestly, "Couldn't save · Retry" / "Offline". Once it says Saved,
 * the change is on the server: other tabs, the extension and other devices will show it.
 */
export function SaveStatus({
  kind,
  id,
  mode = 'chip',
  problemsOnly = false,
  previewState,
  className = '',
}: SaveStatusProps) {
  const live = useSaveState(kind, id)
  const state = previewState ?? live
  if (problemsOnly && state !== 'error' && state !== 'offline') return null

  if (state === 'idle') {
    if (mode !== 'helper') return null
    return (
      <span className={`${styles.status} ${styles.helper} ${className}`.trim()} role="status">
        Changes save automatically
      </span>
    )
  }

  return (
    <span
      className={`${styles.status} ${styles[state]} ${mode === 'chip' ? styles.chip : styles.helper} ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      {state === 'saving' && <span className={styles.dot} aria-hidden="true" />}
      {state === 'saved' && <CheckIcon size={14} className={styles.icon} />}
      <span>{COPY[state]}</span>
      {state === 'error' && (
        <button type="button" className={styles.retry} onClick={retryNow}>
          Retry
        </button>
      )}
    </span>
  )
}


/** "just now" / "5 min ago" / "3 h ago" / a date. */
function relativeTime(ms: number, now = Date.now()): string {
  const s = Math.round((now - ms) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

interface SaveIndicatorProps {
  kind: OutboxKind
  id: string | null | undefined
  /** Pre-formatted dates for the hover details. */
  created?: string | null
  modified?: string | null
  /** Style-guide / preview only: show this state instead of the live one. */
  previewState?: SaveState
  className?: string
}

/**
 * A quiet, always-present save indicator: a small monotone dot that pulses very gently while
 * saving and otherwise just sits there. Hover shows the details — saved / created / modified.
 * Problems (Couldn't save / Offline) are louder: the dot turns into a ring and the tooltip says
 * so (pair with <SaveStatus> to show the Retry affordance).
 */
export function SaveIndicator({
  kind,
  id,
  created,
  modified,
  previewState,
  className = '',
}: SaveIndicatorProps) {
  const live = useSaveState(kind, id)
  const state = previewState ?? live
  const savedAt = previewState === 'saved' ? Date.now() : getLastSavedAt(kind, id)
  // Re-render the relative "saved … ago" while the tooltip could be open.
  const [, tick] = React.useReducer((n: number) => n + 1, 0)

  const headline =
    state === 'saving'
      ? 'Saving…'
      : state === 'error'
        ? "Couldn't save — retrying"
        : state === 'offline'
          ? "Offline — will save when you're back"
          : savedAt
            ? `Saved ${relativeTime(savedAt)}`
            : created
              ? 'All changes saved'
              : 'Not saved yet'

  return (
    <Tooltip onOpenChange={(open) => open && tick()}>
      <TooltipTrigger asChild>
        <span
          className={`${styles.indicator} ${styles[`ind_${state}`] ?? ''} ${className}`.trim()}
          role="status"
          aria-label={headline}
          tabIndex={0}
        >
          <span className={styles.indicatorDot} />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className={styles.indicatorTip}>
        <span className={styles.tipHeadline}>{headline}</span>
        {created && (
          <span className={styles.tipRow}>
            <span className={styles.tipLabel}>Created</span> {created}
          </span>
        )}
        {modified && (
          <span className={styles.tipRow}>
            <span className={styles.tipLabel}>Modified</span> {modified}
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
