'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { ScheduleWidget } from '@/components/widgets/schedule-widget'
import { WeatherWidgetNew } from '@/components/widgets/weather-widget-new'
import { CountdownWidget } from '@/components/widgets/countdown-widget-main'
import { ChevronUpIcon, ChevronDownIcon } from '@/components/icons'
import { useChatContext } from '@/hooks/use-chat-context'
import { MobileDock, type MobilePane } from './mobile-dock'
import styles from './mobile-swipe-shell.module.css'

interface MobileSwipeShellProps {
  notes: React.ReactNode
  tasks: React.ReactNode
}

/* The carousel holds only the two content panes the user rests on. AI and
   Settings are NOT panes: they open as overlays on top (via the dock, or — for
   AI — a swipe past the Tasks edge), leaving the Tasks pane in place underneath. */
const NOTES_INDEX = 0
const TASKS_INDEX = 1
// A left swipe that starts on the Tasks pane (right edge) and pushes at least
// this far past it opens the AI chat on top, without moving the Tasks pane.
const OVERSCROLL_OPEN_PX = 50

function openSettings() {
  window.dispatchEvent(
    new CustomEvent('openSettings', { detail: { tab: 'schedule', toggle: true } }),
  )
}

/** The resize divider from the Figma design: a full-width hairline with a
 *  centered #2b2b2b grip pill. At rest the pill shows 4 dots; while dragging (or
 *  hovering) the hairline turns accent and the pill grows into up/down chevrons. */
function ResizeHandle() {
  return (
    <PanelResizeHandle className={styles.resizeHandle} hitAreaMargins={{ coarse: 20, fine: 14 }}>
      <span className={styles.resizeLine} aria-hidden />
      <span className={styles.resizeGrip} aria-hidden>
        <span className={styles.gripDots}>
          <span className={styles.dot} />
          <span className={styles.dot} />
          <span className={styles.dot} />
          <span className={styles.dot} />
        </span>
        <span className={styles.gripChevrons}>
          <span className={styles.chevStack}>
            <ChevronUpIcon size={16} />
            <ChevronUpIcon size={16} />
          </span>
          <span className={styles.chevStack}>
            <ChevronDownIcon size={16} />
            <ChevronDownIcon size={16} />
          </span>
        </span>
      </span>
    </PanelResizeHandle>
  )
}

/**
 * Full-screen mobile shell. Replaces the draggable dock + adaptive grid at
 * narrow widths with two swipeable full-height panes:
 *   - Notes pane  = notes list/editor (top) + Schedule (bottom)
 *   - Tasks pane  = tasks (top) + Weather + Counter (bottom)
 * Each pane is a vertical PanelGroup so the two halves can be dragged to resize
 * (sizes persist via autoSaveId). AI and Settings don't move the panes: they
 * open as overlays on top (dock buttons, or a swipe past the Tasks edge for AI),
 * so the Tasks pane stays put underneath.
 */
export function MobileSwipeShell({ notes, tasks }: MobileSwipeShellProps) {
  const trackRef = React.useRef<HTMLDivElement>(null)
  const { openChat } = useChatContext()
  const [activePane, setActivePane] = React.useState<MobilePane>('notes')
  // 0 = Notes, 1 = Tasks: the live scroll position between the two content panes,
  // driving the dock's sliding "egg" indicator.
  const [progress, setProgress] = React.useState(0)

  const scrollToIndex = React.useCallback((index: number, smooth = true) => {
    const track = trackRef.current
    if (!track) return
    track.scrollTo({ left: index * track.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  // Tapping a nav item closes any open notes/tasks modal first, then navigates.
  // The notes widget and tasks drawer listen for this event.
  const closeSheets = React.useCallback(
    () => window.dispatchEvent(new CustomEvent('cleartab:close-mobile-sheets')),
    [],
  )

  // Track the active pane + the live egg progress from scroll, and detect a
  // swipe past the Tasks (right) edge to open the AI chat on top.
  React.useEffect(() => {
    const track = trackRef.current
    if (!track) return
    let timer: number | undefined
    let raf = 0
    let touchStartX = 0
    let startedAtEnd = false

    const onScroll = () => {
      if (!raf) {
        raf = window.requestAnimationFrame(() => {
          raf = 0
          const w = track.clientWidth
          if (w) setProgress(Math.min(Math.max(track.scrollLeft / w, 0), 1))
        })
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const width = track.clientWidth
        if (!width) return
        setActivePane(Math.round(track.scrollLeft / width) === TASKS_INDEX ? 'tasks' : 'notes')
      }, 120)
    }

    // The track can't scroll past Tasks (it's the last pane), so a leftward swipe
    // that starts there is "overscroll" — we read it from the raw touch delta and
    // open the AI chat on top instead of moving anything.
    const onTouchStart = (e: TouchEvent) => {
      touchStartX = e.touches[0]?.clientX ?? 0
      const maxScroll = track.scrollWidth - track.clientWidth
      startedAtEnd = track.scrollLeft >= maxScroll - 2
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (!startedAtEnd) return
      const endX = e.changedTouches[0]?.clientX ?? touchStartX
      if (endX - touchStartX <= -OVERSCROLL_OPEN_PX) openChat()
    }

    track.addEventListener('scroll', onScroll, { passive: true })
    track.addEventListener('touchstart', onTouchStart, { passive: true })
    track.addEventListener('touchend', onTouchEnd, { passive: true })
    return () => {
      track.removeEventListener('scroll', onScroll)
      track.removeEventListener('touchstart', onTouchStart)
      track.removeEventListener('touchend', onTouchEnd)
      window.clearTimeout(timer)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [openChat])

  return (
    <div className={styles.shell}>
      <div className={styles.track} ref={trackRef}>
        {/* Notes pane */}
        <section className={styles.slot} data-testid="mobile-pane-notes" aria-label="Notes">
          {/* Schedule starts "mini": ~15% keeps it under the widget's 120px
              mini threshold, and minSize ~8% lets it shrink to the ~60px mini
              target. autoSaveId is versioned so this new default overrides any
              previously-saved split. */}
          <PanelGroup direction="vertical" autoSaveId="mobile-notes-split-v2" className={styles.paneGroup}>
            <Panel defaultSize={85} minSize={22} className={styles.panel}>
              {notes}
            </Panel>
            <ResizeHandle />
            <Panel defaultSize={15} minSize={8} className={styles.panel}>
              <ScheduleWidget />
            </Panel>
          </PanelGroup>
        </section>

        {/* Tasks pane */}
        <section className={styles.slot} data-testid="mobile-pane-tasks" aria-label="Tasks">
          <PanelGroup direction="vertical" autoSaveId="mobile-tasks-split" className={styles.paneGroup}>
            <Panel defaultSize={56} minSize={22} className={styles.panel}>
              {tasks}
            </Panel>
            <ResizeHandle />
            <Panel defaultSize={44} minSize={22} className={styles.panel}>
              <PanelGroup direction="vertical" autoSaveId="mobile-weather-countdown-split-v2" className={styles.innerPaneGroup}>
                <Panel defaultSize={58} minSize={20} className={styles.panel}>
                  <WeatherWidgetNew />
                </Panel>
                <ResizeHandle />
                <Panel defaultSize={42} minSize={20} className={styles.panel}>
                  <CountdownWidget />
                </Panel>
              </PanelGroup>
            </Panel>
          </PanelGroup>
        </section>
      </div>

      {/* Reserves the fixed dock's footprint so pane content isn't hidden behind it. */}
      <div className={styles.dockSpacer} aria-hidden />

      {/* The dock is portaled to <body> so it can sit ABOVE the AI/Settings
          DockPanel overlay (which also portals to body at z 99999) and stay
          tappable while an overlay is open. */}
      {typeof document !== 'undefined' &&
        createPortal(
          <MobileDock
            activePane={activePane}
            progress={progress}
            onSelectNotes={() => { closeSheets(); scrollToIndex(NOTES_INDEX) }}
            onSelectTasks={() => { closeSheets(); scrollToIndex(TASKS_INDEX) }}
            onOpenAi={() => { closeSheets(); openChat() }}
            onOpenSettings={() => { closeSheets(); openSettings() }}
          />,
          document.body,
        )}
    </div>
  )
}
