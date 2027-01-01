'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { cn } from '@/lib/utils'
import { useOverlayOpen } from '../../lib/overlay-open'
import styles from './dock-panel.module.css'

type Placement = 'top' | 'bottom' | 'left' | 'right'

interface DockPanelProps {
  isOpen: boolean
  onClose: () => void
  /** CSS selector for the trigger this panel grows from (e.g. a data-testid
   * attribute selector). Looked up fresh via document.querySelector each time
   * the panel opens, rather than a React ref, so it works for triggers mounted
   * anywhere in the tree -- including ones decoupled from this panel's own
   * render tree (e.g. Settings, which opens via a global custom event, or a
   * button inside a dashboard widget). Optional when `anchorEl` is given. */
  anchorSelector?: string
  /** A specific element to grow from, taking precedence over `anchorSelector`.
   * Use when the trigger varies per open (e.g. the task modal, which opens from
   * any task row or add button) so the panel is contextual to what was clicked. */
  anchorEl?: HTMLElement | null
  children: React.ReactNode
  className?: string
  /** Side the panel prefers to open on. It auto-flips to another side when the
   * preferred one would overflow the viewport. Defaults to 'top' -- the panel
   * grows upward from a dock button sitting at the bottom of the screen. */
  preferredPlacement?: Placement
  /** Keep `children` mounted while closed (hidden) instead of unmounting them.
   * Used when the content is expensive to build (e.g. a Quill editor) so opening
   * is instant after the first time. Defaults to false (unmount on close). */
  keepMounted?: boolean
  /** For top/bottom placement, align the panel to its trigger (clamped into the
   * viewport) instead of centering it on the viewport. Dock-triggered panels
   * leave this off -- the dock sits center-bottom, so viewport-centering reads
   * as growing out of it. A popover triggered from an arbitrary widget (e.g. a
   * task row) turns it ON so the panel stays attached to what was clicked rather
   * than jumping to screen center. Mirrors what left/right placement already do
   * on the vertical axis. Defaults to false. */
  anchorToTrigger?: boolean
  /** Class applied to the scrim element, to tint it per-caller (sets the
   * `--scrim-bg` / `--scrim-blur` custom properties). */
  scrimClassName?: string
  /** Modal mode: the scrim captures clicks, so nothing behind the panel is clickable. A click
   *  on it closes the panel only when `dismissible`; otherwise the panel nudges instead. */
  modal?: boolean
  /** With `modal`: whether a click on the overlay closes the panel (e.g. only while unedited). */
  dismissible?: boolean
  /** Backdrop blur for the scrim (animated on/off with it), e.g. "blur(1px)". */
  scrimBlur?: string
  /** Use the trigger-spotlight scrim (dims all but the trigger) rather than a
   * full-viewport wash. Defaults to `anchorToTrigger`, so contextual popovers
   * spotlight by default; pass `false` to keep trigger-anchored positioning but
   * use a uniform wash (which `backdrop-filter` can blur). */
  spotlight?: boolean
}

/** Broadcast whenever any DockPanel opens, so every other open one closes --
 * only one dock panel is visible at a time regardless of how it was opened
 * (dock click, keyboard shortcut, global custom event). */
const DOCK_PANEL_OPEN_EVENT = 'dockpanel:open'

/** Gap between the panel and its trigger, and the minimum margin we keep
 * between the panel and the viewport edges when deciding whether a side fits. */
const GAP = 14
const VIEWPORT_PAD = 16
/** Keep the tail at least this far from the panel's corners so it always reads
 * as attached, even when the trigger is near the viewport edge. */
const TAIL_INSET = 16

/** The side a dock panel should grow toward by default: away from the edge the
 * dock sits on (the roomy side), read from the shared `dock-position` setting.
 * So a left dock opens panels to the right, a bottom dock opens them upward, etc.
 * A caller can still override this with an explicit `preferredPlacement`. */
function dockAwayPlacement(): Placement {
  const pos = typeof window !== 'undefined' ? window.localStorage.getItem('dock-position') : null
  switch (pos) {
    case 'left': return 'right'
    case 'right': return 'left'
    case 'top': return 'bottom'
    default: return 'top' // 'bottom' or unset: grow upward
  }
}

/** Pick the first side (preferred first) on which the panel fits inside the
 * viewport. Falls back to the preferred side when nothing fits outright. */
function choosePlacement(
  a: DOMRect,
  vw: number,
  vh: number,
  pw: number,
  ph: number,
  preferred: Placement,
): Placement {
  const fits: Record<Placement, boolean> = {
    top: a.top - GAP - ph >= VIEWPORT_PAD,
    bottom: a.bottom + GAP + ph <= vh - VIEWPORT_PAD,
    right: a.right + GAP + pw <= vw - VIEWPORT_PAD,
    left: a.left - GAP - pw >= VIEWPORT_PAD,
  }
  const order: Placement[] = [preferred, 'top', 'bottom', 'right', 'left']
  for (const p of order) {
    if (fits[p]) return p
  }
  return preferred
}

/**
 * A panel that grows from its trigger instead of appearing as a centered,
 * backdrop-blocking modal. There's no overlay at all: a pointerdown anywhere
 * outside the panel closes it, so the trigger (and everything else) stays
 * clickable -- clicking another dock button closes this panel and opens that
 * one. The panel opens on the preferred side of the trigger when there's room,
 * and flips to another side (below, or to the left/right) when the preferred
 * side would run off-screen. The tail always points back at the trigger, so
 * the panel reads as growing out of the button. The tail lives inside the same
 * animated wrapper as the panel (so it scales/fades/moves in lockstep with it)
 * but as a sibling of the scrolling panel, not a child -- the panel's
 * overflow-y: auto would otherwise clip the tail where it pokes out past the
 * panel's edge.
 */
export function DockPanel({
  isOpen,
  onClose,
  anchorSelector,
  anchorEl,
  children,
  className,
  preferredPlacement,
  keepMounted = false,
  anchorToTrigger = false,
  scrimClassName,
  modal = false,
  dismissible = true,
  scrimBlur = 'blur(0px)',
  spotlight,
}: DockPanelProps) {
  // Spotlight by default for contextual popovers; a caller can force the uniform
  // wash (e.g. to get a blurred backdrop) while keeping trigger-anchored position.
  const useSpotlight = spotlight ?? anchorToTrigger
  // Grow away from the dock by default; an explicit prop always wins.
  const effectivePlacement = preferredPlacement ?? dockAwayPlacement()
  // The element the panel grows from: an explicit element wins, else the selector
  // (looked up fresh each time so it works for triggers anywhere in the tree).
  const resolveAnchor = React.useCallback(
    (): Element | null => anchorEl ?? (anchorSelector ? document.querySelector(anchorSelector) : null),
    [anchorEl, anchorSelector],
  )
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null)
  // The trigger's own corner rounding, so the spotlight hole (see the scrim
  // below) matches the trigger's shape instead of being a bare rectangle.
  const [anchorRadius, setAnchorRadius] = React.useState<string>('0px')
  const [viewport, setViewport] = React.useState({ w: 0, h: 0 })
  const [panelSize, setPanelSize] = React.useState({ w: 0, h: 0 })
  const [placement, setPlacement] = React.useState<Placement>(effectivePlacement)
  // keepMounted renders the panel even while closed; portaling it on the first
  // client render (which the server didn't produce) is a hydration mismatch, so
  // we only mount the portal after the first commit.
  const [mounted, setMounted] = React.useState(false)
  React.useEffect(() => setMounted(true), [])
  // Raise the global overlay flag while open so popovers/tooltips spawned from
  // the panel (e.g. the task sheet's due-by date picker) resolve to the overlay
  // z-index band rather than the ground band (see useOverlayOpen).
  useOverlayOpen(isOpen)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const panelId = React.useId()
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose
  const modalRef = React.useRef(modal)
  modalRef.current = modal
  const dismissibleRef = React.useRef(dismissible)
  dismissibleRef.current = dismissible
  // A refused dismiss (modal + not dismissible) gives the panel a small nudge.
  const [nudge, setNudge] = React.useState(0)
  const [nudging, setNudging] = React.useState(false)
  React.useEffect(() => {
    if (!nudge) return
    setNudging(true)
    const t = window.setTimeout(() => setNudging(false), 320)
    return () => window.clearTimeout(t)
  }, [nudge])
  const onScrimPointerDown = React.useCallback(() => {
    if (dismissibleRef.current) onCloseRef.current()
    else setNudge((n) => n + 1)
  }, [])
  // Set by a React pointerdown handler on the panel, which (unlike a DOM
  // contains() check) also catches events from the panel's own portaled
  // descendants -- React events bubble through portals.
  const pointerInsideRef = React.useRef(false)

  // Measure the trigger + viewport (and the panel, once it has mounted) and
  // decide which side to open on. Runs in a layout effect so the placement is
  // resolved before the browser paints, avoiding a flash on the wrong side.
  React.useLayoutEffect(() => {
    if (!isOpen) return
    const update = () => {
      const el = resolveAnchor()
      if (!el) return
      const a = el.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      setAnchorRect(a)
      if (el instanceof Element) setAnchorRadius(getComputedStyle(el).borderRadius || '0px')
      setViewport({ w: vw, h: vh })
      const panel = panelRef.current
      if (panel) {
        const pw = panel.offsetWidth
        const ph = panel.offsetHeight
        setPanelSize({ w: pw, h: ph })
        setPlacement(choosePlacement(a, vw, vh, pw, ph, effectivePlacement))
      }
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [isOpen, resolveAnchor, effectivePlacement])

  // Re-measure once the panel is actually in the DOM (the effect above runs
  // before it mounts, so panelRef is null on the first pass).
  React.useLayoutEffect(() => {
    if (!isOpen || !anchorRect) return
    const panel = panelRef.current
    if (!panel) return
    const pw = panel.offsetWidth
    const ph = panel.offsetHeight
    setPanelSize({ w: pw, h: ph })
    setPlacement(choosePlacement(anchorRect, viewport.w, viewport.h, pw, ph, effectivePlacement))
  }, [isOpen, anchorRect, viewport.w, viewport.h, effectivePlacement])

  React.useEffect(() => {
    if (!isOpen) return
    window.dispatchEvent(new CustomEvent(DOCK_PANEL_OPEN_EVENT, { detail: panelId }))
    const handleOtherOpened = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== panelId) onCloseRef.current()
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    // Bubble phase on document: React's root listener (which sets
    // pointerInsideRef) runs before this.
    const handlePointerDown = (e: PointerEvent) => {
      const inside = pointerInsideRef.current
      pointerInsideRef.current = false
      if (inside) return
      // Modal: the scrim owns outside clicks (see onScrimPointerDown).
      if (modalRef.current) return
      // Our own trigger: leave it to its click handler, so re-clicking the
      // button doesn't close-then-reopen the panel.
      const anchor = resolveAnchor()
      if (anchor && e.target instanceof Node && anchor.contains(e.target)) return
      onCloseRef.current()
    }
    window.addEventListener(DOCK_PANEL_OPEN_EVENT, handleOtherOpened)
    window.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      window.removeEventListener(DOCK_PANEL_OPEN_EVENT, handleOtherOpened)
      window.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [isOpen, resolveAnchor, panelId])

  // Lock scrolling of the page behind the panel while it's open. The panel is
  // anchored to its trigger and doesn't follow scroll, so letting the page move
  // would drift it (and its spotlight) away from the trigger -- noticeable on a
  // long list or on mobile. We block wheel/touch that start outside the panel
  // rather than toggling overflow on the body, since the real scroller varies
  // (a grid container here, the body elsewhere); the panel's own overflow still
  // scrolls because those events originate inside it.
  React.useEffect(() => {
    if (!isOpen) return
    const blockOutside = (e: Event) => {
      const panel = panelRef.current
      if (panel && e.target instanceof Node && panel.contains(e.target)) return
      e.preventDefault()
    }
    const opts = { passive: false, capture: true } as const
    window.addEventListener('wheel', blockOutside, opts)
    window.addEventListener('touchmove', blockOutside, opts)
    return () => {
      window.removeEventListener('wheel', blockOutside, true)
      window.removeEventListener('touchmove', blockOutside, true)
    }
  }, [isOpen])

  if (typeof document === 'undefined' || !mounted) return null

  // Derive the positioner placement, the tail, and the scale-in origin from the
  // chosen side. For top/bottom the panel is centered on the viewport (matching
  // the dock panels) and the tail slides along the bottom/top edge to sit under
  // the trigger; for left/right the panel is centered on the trigger's vertical
  // midpoint (clamped into the viewport) and the tail sits on the near edge.
  const positionerStyle: React.CSSProperties = {}
  const tailStyle: React.CSSProperties = {}
  let tailClass = styles.tailDown
  let transformOrigin = '50% 100%'
  let initialOffset: { x?: number; y?: number } = { y: 8 }

  if (anchorRect) {
    const centerX = anchorRect.left + anchorRect.width / 2
    const centerY = anchorRect.top + anchorRect.height / 2

    if (placement === 'top' || placement === 'bottom') {
      // Where the panel's left edge lands. By default the panel centers on the
      // viewport (matching the dock, which sits center-bottom) and only the tail
      // slides under the trigger. With anchorToTrigger the panel instead aligns
      // to the trigger's center -- clamped into the viewport like the left/right
      // placements clamp vertically -- so a popover grown from an arbitrary
      // widget stays attached to it rather than jumping to screen center.
      let panelLeft: number
      if (anchorToTrigger) {
        const desiredLeft = centerX - panelSize.w / 2
        panelLeft = Math.max(VIEWPORT_PAD, Math.min(desiredLeft, viewport.w - VIEWPORT_PAD - panelSize.w))
        positionerStyle.left = `${panelLeft}px`
      } else {
        panelLeft = viewport.w / 2 - panelSize.w / 2
        positionerStyle.left = '50%'
        positionerStyle.transform = 'translateX(-50%)'
      }
      // Tail position (relative to the panel's own left edge) under the trigger,
      // clamped to stay attached when the trigger is near the panel's corners.
      const tailX = panelSize.w
        ? Math.max(TAIL_INSET, Math.min(centerX - panelLeft, panelSize.w - TAIL_INSET))
        : centerX - panelLeft
      const tailLeft = `${tailX}px`
      tailStyle.left = tailLeft
      if (placement === 'top') {
        positionerStyle.bottom = `calc(100vh - ${anchorRect.top}px + ${GAP}px)`
        transformOrigin = `${tailLeft} 100%`
        tailClass = styles.tailDown
        initialOffset = { y: 8 }
      } else {
        positionerStyle.top = `${anchorRect.bottom + GAP}px`
        transformOrigin = `${tailLeft} 0%`
        tailClass = styles.tailUp
        initialOffset = { y: -8 }
      }
    } else {
      const ph = panelSize.h
      const desiredTop = centerY - ph / 2
      const clampedTop = Math.max(VIEWPORT_PAD, Math.min(desiredTop, viewport.h - VIEWPORT_PAD - ph))
      const tailTop = ph
        ? Math.max(TAIL_INSET, Math.min(centerY - clampedTop, ph - TAIL_INSET))
        : centerY - clampedTop
      positionerStyle.top = `${clampedTop}px`
      tailStyle.top = `${tailTop}px`
      if (placement === 'right') {
        positionerStyle.left = `${anchorRect.right + GAP}px`
        transformOrigin = `0% ${tailTop}px`
        tailClass = styles.tailLeft
        initialOffset = { x: -8 }
      } else {
        positionerStyle.left = `${anchorRect.left - GAP - panelSize.w}px`
        transformOrigin = `100% ${tailTop}px`
        tailClass = styles.tailRight
        initialOffset = { x: 8 }
      }
    }
  }

  /* A cosmetic scrim that slightly dims the content behind the panel. It never
     captures pointer events (see .scrim), so the panel stays a non-blocking
     popover: clicking outside still closes it.

     Dock-triggered panels use a uniform wash over the whole viewport. A
     contextual popover (anchorToTrigger) instead "spotlights" its trigger: a
     box sized to the trigger paints the same wash OUTWARD via a large
     box-shadow, leaving the trigger itself as a clear hole so the selected item
     stays at full brightness and reads as lifted above the dim. This is
     geometry, not z-index, so it works wherever the trigger sits in the DOM --
     no fighting the stacking contexts that the dashboard's transforms/opacity
     create around a task row. */
  const scrim =
    useSpotlight && anchorRect ? (
      <motion.div
        key="dock-scrim"
        className={cn(styles.scrimSpotlight, scrimClassName)}
        style={{
          top: anchorRect.top,
          left: anchorRect.left,
          width: anchorRect.width,
          height: anchorRect.height,
          borderRadius: anchorRadius,
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      />
    ) : (
      <motion.div
        key="dock-scrim"
        className={cn(styles.scrim, modal && styles.scrimModal, scrimClassName)}
        // The wash and its blur tween together: quick on, a little slower off.
        initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
        animate={{
          opacity: 1,
          backdropFilter: scrimBlur,
          transition: { duration: 0.18, ease: [0.16, 1, 0.3, 1] },
        }}
        exit={{
          opacity: 0,
          backdropFilter: 'blur(0px)',
          transition: { duration: 0.28, ease: [0.4, 0, 0.2, 1] },
        }}
        onPointerDown={modal ? onScrimPointerDown : undefined}
      />
    )

  const transition = { duration: 0.18, ease: [0.16, 1, 0.3, 1] as const }

  // keepMounted: the panel stays in the DOM while closed (just hidden), so its
  // children -- an expensive editor, say -- aren't rebuilt on every open. The
  // scrim still mounts/unmounts (it's cheap and has no state).
  if (keepMounted) {
    return createPortal(
      <>
        <AnimatePresence>{isOpen && anchorRect && scrim}</AnimatePresence>
        {/* Plain div for positioning (see note in the non-keepMounted branch). */}
        <div
          className={styles.panelPositioner}
          style={{ ...positionerStyle, ...(isOpen ? null : { pointerEvents: 'none' }) }}
          aria-hidden={!isOpen}
        >
          <motion.div
            className={styles.panelMotion}
            style={{ transformOrigin }}
            initial={false}
            animate={isOpen ? { opacity: 1, scale: 1, x: 0, y: 0 } : { opacity: 0, scale: 0.92, ...initialOffset }}
            transition={transition}
            onPointerDown={() => { pointerInsideRef.current = true }}
          >
            <div ref={panelRef} className={cn(styles.panel, nudging && styles.nudge, className)}>
              {children}
            </div>
            <div className={cn(styles.tail, tailClass)} style={tailStyle} />
          </motion.div>
        </div>
      </>,
      document.body,
    )
  }

  return createPortal(
    <AnimatePresence>
      {isOpen && anchorRect && [
        scrim,
        /* Plain div for positioning, not a motion component: framer-motion owns
           the `transform` CSS property entirely once scale is animated on an
           element, which would silently overwrite the transform set here. */
        <div key="dock-panel" className={styles.panelPositioner} style={positionerStyle}>
          <motion.div
            className={styles.panelMotion}
            style={{ transformOrigin }}
            initial={{ opacity: 0, scale: 0.92, ...initialOffset }}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, ...initialOffset }}
            transition={transition}
            onPointerDown={() => { pointerInsideRef.current = true }}
          >
            <div ref={panelRef} className={cn(styles.panel, nudging && styles.nudge, className)}>
              {children}
            </div>
            <div className={cn(styles.tail, tailClass)} style={tailStyle} />
          </motion.div>
        </div>,
      ]}
    </AnimatePresence>,
    document.body,
  )
}
