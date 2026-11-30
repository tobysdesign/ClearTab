'use client'

import * as React from 'react'
import { NotesGlyphIcon, TasksGlyphIcon, SettingsGlyphIcon } from '@/components/icons/dock-icons'
import { DockIconButton } from '@cleartab/ui'
import { AiShaderButton } from '@/components/ai/ai-shader-button'
import { cn } from '@/lib/utils'
import styles from './mobile-dock.module.css'

export type MobilePane = 'notes' | 'tasks'

interface MobileDockProps {
  /** Which content pane is currently shown; its icon is highlighted. */
  activePane: MobilePane
  /** Live swipe position between Notes (0) and Tasks (1); drives the sliding egg. */
  progress: number
  onSelectNotes: () => void
  onSelectTasks: () => void
  /** Open the AI chat overlay (same as swiping to the AI position). */
  onOpenAi: () => void
  /** Open settings (same as swiping to the Settings position). */
  onOpenSettings: () => void
}

/**
 * The mobile navigation dock: a fixed bottom bar replacing the desktop dock's
 * draggable handle + keyboard-shortcuts button. Four actions — Notes and Tasks
 * switch the swipe pane (the active one is highlighted), AI opens the chat
 * overlay, and Settings opens the settings drawer. There is no drag handle and
 * no reposition: on mobile the dock is pinned to the bottom.
 */
export function MobileDock({
  activePane,
  progress,
  onSelectNotes,
  onSelectTasks,
  onOpenAi,
  onOpenSettings,
}: MobileDockProps) {
  return (
    <nav className={styles.dock} aria-label="Mobile navigation">
      <div
        className={styles.pill}
        // The egg's position is interpolated in CSS from this live value, so it
        // slides under the finger as you swipe between the Notes and Tasks panes.
        style={{ ['--nav-progress' as string]: progress }}
      >
        {/* Sliding "egg" highlight behind the active content-pane icon. */}
        <span className={styles.egg} aria-hidden />

        <DockIconButton
          onClick={onSelectNotes}
          title="Notes"
          data-testid="mobile-nav-notes"
          className={cn(styles.navButton, activePane === 'notes' && styles.navButtonActive)}
        >
          <NotesGlyphIcon size={32} />
        </DockIconButton>

        <DockIconButton
          onClick={onSelectTasks}
          title="Tasks"
          data-testid="mobile-nav-tasks"
          className={cn(styles.navButton, activePane === 'tasks' && styles.navButtonActive)}
        >
          <TasksGlyphIcon size={32} />
        </DockIconButton>

        {/* data-testid must match the anchor the AI chat's DockPanel looks for
            ('ai-chat-trigger') so the panel can grow from this button. On mobile
            the desktop dock that normally carries this id isn't rendered. */}
        <AiShaderButton
          onClick={onOpenAi}
          tooltip="AI chat"
          data-testid="ai-chat-trigger"
          className={styles.aiButton}
        />

        {/* data-testid must match the Settings drawer's DockPanel anchor
            ('settings-trigger') so the drawer can grow from this button. */}
        <DockIconButton
          onClick={onOpenSettings}
          title="Settings"
          data-testid="settings-trigger"
          className={styles.navButton}
        >
          <SettingsGlyphIcon size={32} />
        </DockIconButton>
      </div>
    </nav>
  )
}
