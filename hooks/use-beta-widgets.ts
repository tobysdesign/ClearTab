'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { usePreferences } from '@/hooks/use-preferences'
import type { PanelNode, DropZone } from '@/lib/panel-tree'
import { presetToTree, moveWidget, setSizesByVisibleLeaves, pruneUnknownWidgets } from '@/lib/panel-tree'
import { apiFetch } from '@/lib/api-fetch'

export type BetaPresetLayout = 'notetaker' | 'even' | 'taskmaster' | 'custom'

export type WidgetId = 'notes' | 'tasks' | 'schedule' | 'weather' | 'countdown'

export interface CustomLayoutState {
  tree: PanelNode | null
}

export interface WidgetMeta {
  id: WidgetId
  name: string
  icon: string
}

export const WIDGET_METADATA: Record<WidgetId, WidgetMeta> = {
  notes: { id: 'notes', name: 'Notes', icon: '📝' },
  tasks: { id: 'tasks', name: 'Tasks', icon: '✓' },
  schedule: { id: 'schedule', name: 'Schedule', icon: '📅' },
  weather: { id: 'weather', name: 'Weather', icon: '☁️' },
  countdown: { id: 'countdown', name: 'Counter', icon: '⏳' },
}

// A saved custom layout can still name a widget we've since removed (e.g. the old
// 'recorder'); this guards the tree load so an unknown id is pruned, not rendered.
const isKnownWidget = (id: string): boolean =>
  Object.prototype.hasOwnProperty.call(WIDGET_METADATA, id)

export type WidgetVisibilityState = Record<WidgetId, boolean>

export const DEFAULT_WIDGET_STATE: WidgetVisibilityState = {
  notes: true,
  tasks: true,
  schedule: true,
  weather: true,
  countdown: true,
}

// A preset is a starting point: selecting it applies this default visibility, which the
// user can then toggle freely. "Focus" (taskmaster) starts with just Notes + Tasks; every
// preset's tree still contains all widgets, so any one toggled on has a slot.
export const PRESET_DEFAULT_VISIBILITY: Record<Exclude<BetaPresetLayout, 'custom'>, WidgetVisibilityState> = {
  notetaker: DEFAULT_WIDGET_STATE,
  // Layout 2: everything on.
  even: DEFAULT_WIDGET_STATE,
  // Layout 3: Schedule | Notes | Tasks; Weather + Countdown off by default.
  taskmaster: { notes: true, tasks: true, schedule: true, weather: false, countdown: false },
}

export type DockPosition = 'top' | 'left' | 'right' | 'bottom'

// The side a dock overlay (tooltip/popover) should open toward: away from the edge the
// dock sits on, which is also the direction with the most room. Keeps every dock icon's
// overlay pointing the same way and auto-follows wherever the dock is moved.
export type OverlaySide = 'top' | 'right' | 'bottom' | 'left'
export function awayFromDock(position: DockPosition): OverlaySide {
  switch (position) {
    case 'left': return 'right'
    case 'right': return 'left'
    case 'top': return 'bottom'
    case 'bottom': return 'top'
  }
}

export interface LayoutPresetMeta {
  id: BetaPresetLayout
  name: string
  description: string
}

export const LAYOUT_PRESET_METADATA: Record<BetaPresetLayout, LayoutPresetMeta> = {
  notetaker: {
    id: 'notetaker',
    name: 'Notetaker',
    description: 'Notes tall on left, Tasks top right, utilities grid below',
  },
  even: {
    name: 'Overview',
    id: 'even',
    description: 'Notes, then Weather over Schedule, then Tasks over Countdown — everything in three columns',
  },
  taskmaster: {
    name: 'Focus',
    id: 'taskmaster',
    description: 'Schedule, Notes and Tasks across three columns; Weather & Countdown hidden — toggle on to pair them back',
  },
  custom: {
    name: 'Custom',
    id: 'custom',
    description: 'A drag-to-tile arrangement forked from whichever layout was active when you started dragging',
  },
}

// Widget visibility maps compared by value, ignoring key order
function sameWidgets(a: Record<string, boolean>, b: Record<string, boolean>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) if (Boolean(a[key]) !== Boolean(b[key])) return false
  return true
}

const PRESET_LAYOUT_KEY = 'cleartab-preset-layout-v4'
const WIDGET_STATE_KEY = 'cleartab-beta-widgets-v4'
const CUSTOM_LAYOUT_KEY = 'cleartab-custom-layout-v1'

export function useBetaWidgets() {
  const [presetLayout, setPresetLayoutState] = useState<BetaPresetLayout>(() => {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        const stored = window.localStorage.getItem(PRESET_LAYOUT_KEY) as BetaPresetLayout | null
        if (stored === 'notetaker' || stored === 'even' || stored === 'taskmaster' || stored === 'custom') {
          return stored
        }
      } catch {}
    }
    return 'notetaker'
  })

  const [widgets, setWidgets] = useState<WidgetVisibilityState>(() => {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        const stored = window.localStorage.getItem(WIDGET_STATE_KEY)
        if (stored) {
          const parsed = JSON.parse(stored)
          return { ...DEFAULT_WIDGET_STATE, ...parsed }
        }
      } catch (e) {
        console.warn('Failed to read widget visibility state from localStorage', e)
      }
    }
    return DEFAULT_WIDGET_STATE
  })

  const [customLayout, setCustomLayout] = useState<CustomLayoutState>(() => {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        const stored = window.localStorage.getItem(CUSTOM_LAYOUT_KEY)
        if (stored) {
          const parsed = JSON.parse(stored) as CustomLayoutState
          if (parsed && (parsed.tree === null || typeof parsed.tree === 'object')) {
            return { tree: parsed.tree ? pruneUnknownWidgets(parsed.tree, isKnownWidget) : null }
          }
        }
      } catch (e) {
        console.warn('Failed to read custom layout from localStorage', e)
      }
    }
    return { tree: null }
  })

  // Apply the saved layout once, from the first fresh (not cached placeholder) response.
  // Later refetches follow our own saves, so re-applying them could only clobber edits.
  const { data: preferences, isPlaceholderData } = usePreferences()
  const appliedServerLayoutRef = useRef(false)
  // What the server last had, so loading a tab doesn't write the same layout back
  const lastSyncedLayoutRef = useRef<string | null>(null)
  useEffect(() => {
    if (appliedServerLayoutRef.current || !preferences || isPlaceholderData) return
    appliedServerLayoutRef.current = true
    const data = preferences
    const isPreset =
      data.layout === 'notetaker' || data.layout === 'even' ||
      data.layout === 'taskmaster' || data.layout === 'custom'
    const nextLayout: BetaPresetLayout = isPreset ? data.layout : presetLayout
    const nextWidgets = data.widgets && typeof data.widgets === 'object' ? { ...widgets, ...data.widgets } : widgets
    const nextCustom =
      data.customLayout && typeof data.customLayout === 'object'
        ? { tree: data.customLayout.tree ? pruneUnknownWidgets(data.customLayout.tree, isKnownWidget) : null }
        : customLayout

    // Only replace state that actually differs. New objects with the same content
    // rebuilt the panel tree and re-laid out the whole dashboard (layout shift).
    if (nextLayout !== presetLayout) setPresetLayoutState(nextLayout)
    if (!sameWidgets(nextWidgets, widgets)) setWidgets(nextWidgets)
    if (JSON.stringify(nextCustom) !== JSON.stringify(customLayout)) setCustomLayout(nextCustom)
    // Same key order as the state that's compared in the save effect
    lastSyncedLayoutRef.current = JSON.stringify({
      layout: nextLayout,
      widgets: sameWidgets(nextWidgets, widgets) ? widgets : nextWidgets,
      customLayout: JSON.stringify(nextCustom) !== JSON.stringify(customLayout) ? nextCustom : customLayout,
    })
    // Runs once per page from the first server response; the closure values are the initial state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferences, isPlaceholderData])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return
    try {
      window.localStorage.setItem(PRESET_LAYOUT_KEY, presetLayout)
      window.localStorage.setItem(WIDGET_STATE_KEY, JSON.stringify(widgets))
      window.localStorage.setItem(CUSTOM_LAYOUT_KEY, JSON.stringify(customLayout))
    } catch (e) {
      console.warn('Failed to save layout preset to localStorage', e)
    }
  }, [presetLayout, widgets, customLayout])

  useEffect(() => {
    // Only sync real changes: skip until the server layout has loaded, and skip
    // when nothing differs from what the server already has
    if (!appliedServerLayoutRef.current) return
    const snapshot = JSON.stringify({ layout: presetLayout, widgets, customLayout })
    if (snapshot === lastSyncedLayoutRef.current) return
    const timeoutId = setTimeout(() => {
      lastSyncedLayoutRef.current = snapshot
      apiFetch('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layout: presetLayout, widgets, customLayout }),
      }).catch((e) => console.warn('Failed to sync beta layout preferences to DB', e))
    }, 500)
    return () => clearTimeout(timeoutId)
  }, [presetLayout, widgets, customLayout])

  const setPresetLayout = useCallback((layout: BetaPresetLayout) => {
    setPresetLayoutState(layout)
    // Selecting a named preset resets widget visibility to that preset's default
    // starting point; 'custom' keeps whatever is currently toggled.
    if (layout !== 'custom') {
      setWidgets(PRESET_DEFAULT_VISIBILITY[layout])
    }
  }, [])

  const toggleWidget = useCallback((id: WidgetId) => {
    setWidgets((prev) => {
      // Ensure at least 1 widget is always visible
      const activeCount = Object.values(prev).filter(Boolean).length
      if (prev[id] && activeCount <= 1) {
        return prev
      }
      return { ...prev, [id]: !prev[id] }
    })
  }, [])

  const moveWidgetInCustomLayout = useCallback((draggedId: WidgetId, targetId: WidgetId, zone: DropZone) => {
    setCustomLayout((prevCustom) => {
      const baseTree =
        presetLayout === 'custom' && prevCustom.tree
          ? prevCustom.tree
          : presetToTree(presetLayout === 'custom' ? 'notetaker' : presetLayout)
      return { tree: moveWidget(baseTree, draggedId, targetId, zone) }
    })
    setPresetLayoutState('custom')
  }, [presetLayout])

  // Persist a panel drag-resize. Like rearrange, any customisation of a preset forks it into
  // a 'custom' layout; the new sizes land in the stored tree (matched by the divider's visible
  // widgets) and sync to localStorage + the DB via the effects above. A drag that didn't change
  // anything (no matching split, or same sizes) is a no-op and does NOT fork the preset.
  const resizeInCustomLayout = useCallback(
    (leftLeaves: WidgetId[], rightLeaves: WidgetId[], sizes: [number, number]) => {
      const isVisible = (id: WidgetId) => widgets[id] ?? true
      const baseTree =
        presetLayout === 'custom' && customLayout.tree
          ? customLayout.tree
          : presetToTree(presetLayout === 'custom' ? 'notetaker' : presetLayout)
      const nextTree = setSizesByVisibleLeaves(baseTree, isVisible, leftLeaves, rightLeaves, sizes)
      if (nextTree === baseTree) return // nothing matched or no real change
      setCustomLayout({ tree: nextTree })
      setPresetLayoutState('custom')
    },
    [presetLayout, customLayout, widgets],
  )

  const activeCount = useMemo(() => {
    return Object.values(widgets).filter(Boolean).length
  }, [widgets])

  const totalCount = Object.keys(WIDGET_METADATA).length

  return {
    presetLayout,
    setPresetLayout,
    widgets,
    toggleWidget,
    activeCount,
    totalCount,
    customLayout,
    moveWidgetInCustomLayout,
    resizeInCustomLayout,
  }
}
