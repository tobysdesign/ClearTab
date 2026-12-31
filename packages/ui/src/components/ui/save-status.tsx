'use client'

import * as React from 'react'
import { CheckIcon } from '@/components/icons'
import {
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
export function SaveStatus({ kind, id, mode = 'chip', className = '' }: SaveStatusProps) {
  const state = useSaveState(kind, id)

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
