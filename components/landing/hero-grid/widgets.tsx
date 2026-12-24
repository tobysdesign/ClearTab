'use client'

/**
 * Hero-grid widget registry.
 *
 * The camera-fly hero fills its tilted 3D plane with real ClearTab widget
 * cards running in demo mode — the same self-contained `login-*` widgets used
 * on the sign-in screen. They already ship mock data, do no network calls and
 * keep themselves out of the tab order, which makes them safe to drop into a
 * non-interactive background.
 *
 * Everything is registered in ONE array so cards can be added, removed or
 * reordered without touching the grid layout. Each entry declares its own
 * aspect ratio so the masonry-ish grid reads like a real dashboard rather than
 * a uniform tile sheet. Later milestones (M3) can thread an `active` prop
 * through to drive per-widget idle/active states — the entry shape leaves room
 * for that without a rewrite.
 */

import type { ComponentType } from 'react'
import dynamic from 'next/dynamic'

/** Which scripted beat a Notes card showcases while the camera is on it. */
export type NotesBeat = 'write' | 'format' | 'ai'

/** Props a hero demo widget may accept. Login widgets ignore what they don't use. */
export interface HeroWidgetProps {
  active?: boolean
  /** Notes only: which capability this card demonstrates. */
  beat?: NotesBeat
  /** Notes only: start with the note-list sidebar minimised (icon rail). */
  collapsedSidebar?: boolean
}

type HeroWidget = ComponentType<HeroWidgetProps>

const loading = () => null

const NotesWidget = dynamic(
  () => import('@/components/widgets/login-notes-widget').then((m) => ({ default: m.LoginNotesWidget })),
  { ssr: false, loading },
) as HeroWidget

const TasksWidget = dynamic(
  () => import('@/components/widgets/login-tasks-widget').then((m) => ({ default: m.LoginTasksWidget })),
  { ssr: false, loading },
) as HeroWidget

const ScheduleWidget = dynamic(
  () => import('@/components/widgets/login-schedule-widget').then((m) => ({ default: m.LoginScheduleWidget })),
  { ssr: false, loading },
) as HeroWidget

const WeatherWidget = dynamic(
  () => import('@/components/widgets/login-weather-widget').then((m) => ({ default: m.LoginWeatherWidget })),
  { ssr: false, loading },
) as HeroWidget

const RecorderWidget = dynamic(
  () => import('@/components/widgets/login-recorder-widget').then((m) => ({ default: m.LoginRecorderWidget })),
  { ssr: false, loading },
) as HeroWidget

const CountdownWidget = dynamic(
  () => import('@/components/widgets/login-countdown-widget').then((m) => ({ default: m.LoginCountdownWidget })),
  { ssr: false, loading },
) as HeroWidget

/** How many grid cells a card spans. Each widget takes roughly its real
 *  dashboard proportion (see PATTERN) so the field reads like real dashboards. */
export interface HeroGridEntry {
  /** Stable key — used for React keys and future per-card animation offsets. */
  id: string
  Widget: HeroWidget
  /** Column span in fine grid units (see --card-w): roughly the widget's content width. */
  cols: number
  /** Row span (1 = short, 2 = tall). */
  rows: 1 | 2
  /** Notes cards only: the beat this instance plays (write / format). */
  beat?: NotesBeat
  /** Notes cards only: start with the sidebar minimised. */
  collapsedSidebar?: boolean
}

/** How many cards fill the grid. Enough that the zoomed-out field still covers
 *  the viewport behind the hero copy without any empty edge. */
export const HERO_GRID_CARD_COUNT = 32

// Notes cards alternate the two beats: a note being written (sidebar open) and
// text being highlighted with the formatting toolbar (sidebar minimised).
const NOTES_BEATS: NotesBeat[] = ['write', 'format']

/**
 * Each widget's cell span. Spans mirror its real dashboard proportion (fine
 * units: --card-w = 48px, gap 72px): Weather 2 · Recorder/Countdown/Schedule 3 ·
 * Tasks 4 (wide) · Notes 5 (wide). Notes/Tasks/Schedule are tall (2 rows).
 */
type Kind = 'tasks' | 'notes' | 'schedule' | 'weather' | 'recorder' | 'countdown'

const SPECS: Record<Kind, { Widget: HeroWidget; cols: number; rows: 1 | 2 }> = {
  tasks: { Widget: TasksWidget, cols: 4, rows: 2 },
  notes: { Widget: NotesWidget, cols: 5, rows: 2 },
  schedule: { Widget: ScheduleWidget, cols: 3, rows: 2 },
  weather: { Widget: WeatherWidget, cols: 2, rows: 1 },
  recorder: { Widget: RecorderWidget, cols: 3, rows: 1 },
  countdown: { Widget: CountdownWidget, cols: 3, rows: 1 },
}
const KINDS = Object.keys(SPECS) as Kind[]

/** Keep in sync with --cols in hero-grid.module.css. */
const GRID_COLS = 18

/**
 * Lay out the field so the same widget never lands directly beside or above
 * another of its kind — the old repeating 12-card pattern stacked five
 * Schedules down a single column. We simulate the browser's `grid-auto-flow:
 * row` placement (no dense backfill) and, for each slot, pick the
 * least-recently-used kind whose resulting cell has no same-kind neighbour to
 * its left or above. Fully deterministic, so the server and client builds agree.
 */
export const HERO_GRID_WIDGETS: HeroGridEntry[] = (() => {
  const occupied = new Map<string, Kind>() // "row,col" -> kind
  const key = (r: number, c: number) => `${r},${c}`
  const kindAt = (r: number, c: number) => (r < 0 || c < 0 ? undefined : occupied.get(key(r, c)))

  const fits = (r: number, c: number, w: number, h: number) => {
    if (c + w > GRID_COLS) return false
    for (let dr = 0; dr < h; dr++)
      for (let dc = 0; dc < w; dc++) if (occupied.has(key(r + dr, c + dc))) return false
    return true
  }
  // First free spot at/after the auto-placement cursor (row flow, no backfill).
  const findSpot = (sr: number, sc: number, w: number, h: number) => {
    let r = sr
    let c = sc
    // eslint-disable-next-line no-constant-condition
    while (true) {
      if (c + w > GRID_COLS) { r += 1; c = 0; continue }
      if (fits(r, c, w, h)) return { r, c }
      c += 1
    }
  }

  const lastSeen: Record<Kind, number> = {
    tasks: -6, notes: -5, schedule: -4, weather: -3, recorder: -2, countdown: -1,
  }
  let cursorR = 0
  let cursorC = 0
  let notesSeen = 0

  return Array.from({ length: HERO_GRID_CARD_COUNT }, (_unused, i) => {
    const order = [...KINDS].sort((a, b) => lastSeen[a] - lastSeen[b]) // least-recently-used first
    let chosen: { kind: Kind; r: number; c: number } | null = null
    let fallback: { kind: Kind; r: number; c: number } | null = null

    for (const kind of order) {
      const { cols, rows } = SPECS[kind]
      const spot = findSpot(cursorR, cursorC, cols, rows)
      if (!fallback) fallback = { kind, ...spot }
      let clash = false
      for (let dc = 0; dc < cols; dc++) if (kindAt(spot.r - 1, spot.c + dc) === kind) clash = true
      for (let dr = 0; dr < rows; dr++) if (kindAt(spot.r + dr, spot.c - 1) === kind) clash = true
      if (!clash) { chosen = { kind, ...spot }; break }
    }

    const { kind, r, c } = chosen ?? fallback!
    const { Widget, cols, rows } = SPECS[kind]
    for (let dr = 0; dr < rows; dr++)
      for (let dc = 0; dc < cols; dc++) occupied.set(key(r + dr, c + dc), kind)
    cursorR = r
    cursorC = c + cols
    lastSeen[kind] = i

    const entry: HeroGridEntry = { id: `cell-${i}`, Widget, cols, rows }
    if (kind === 'notes') {
      const beat = NOTES_BEATS[notesSeen % NOTES_BEATS.length]
      entry.beat = beat
      entry.collapsedSidebar = beat === 'format' // write → open sidebar; format → minimised
      notesSeen += 1
    }
    return entry
  })
})()
