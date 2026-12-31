'use client'

import * as React from 'react'
import styles from './sync-icon.module.css'

export type SyncIconState = 'idle' | 'syncing'

interface SyncIconProps {
  state?: SyncIconState
  /** When syncing ends mid-loop, the rest of that loop is sped up to land within this many ms. */
  finishWithinMs?: number
  className?: string
}

// Must match the loop duration in sync-icon.module.css (Figma: 5.483s).
const DESIGN_DURATION_S = 5.483

// The exact Figma path (BigAnimation, scaled 138 → 40) ("Continuous stroke · line only", 40×40 ring space): stem (20,13)→(20,40),
// 3½ turns of the r=20 ring ending at the top, then back down (20,0)→(20,26) as the stem.
const STROKE_PATH =
  'M20 13L20 40C8.954 40 0 31.046 0 20C0 8.954 8.954 0 20 0C31.046 0 40 8.954 40 20C40 31.046 31.046 40 20 40' +
  'C8.954 40 0 31.046 0 20C0 8.954 8.954 0 20 0C31.046 0 40 8.954 40 20C40 31.046 31.046 40 20 40' +
  'C8.954 40 0 31.046 0 20C0 8.954 8.954 0 20 0C31.046 0 40 8.954 40 20C40 31.046 31.046 40 20 40' +
  'C8.954 40 0 31.046 0 20C0 8.954 8.954 0 20 0L20 26'

/**
 * The ↓ "done" glyph that doubles as the save spinner (Figma: Loading / Syncing).
 * idle → the arrow. syncing → Figma's loop plays: the head folds away, the stem runs into the
 * button's ring and travels round it, then returns as the arrow. When syncing ends mid-loop the
 * current loop finishes first, so it always lands back on the arrow (never cut off).
 * Sized for ActionButton (40px disc): the ring path sits on the button's own border.
 */
export function SyncIcon({
  state = 'idle',
  finishWithinMs = 800,
  className = '',
}: SyncIconProps) {
  const [running, setRunning] = React.useState(state === 'syncing')
  const syncingRef = React.useRef(state === 'syncing')
  syncingRef.current = state === 'syncing'
  const svgRef = React.useRef<SVGSVGElement>(null)

  React.useEffect(() => {
    const animations = svgRef.current?.getAnimations?.({ subtree: true }) ?? []
    if (state === 'syncing') {
      setRunning(true)
      animations.forEach((a) => a.updatePlaybackRate(1)) // back to design pace
      return
    }
    // Sync finished mid-loop: speed up the rest of THIS loop (same shape, no jump) so it lands
    // on the arrow quickly; each loop's length is therefore variable.
    const loopMs = DESIGN_DURATION_S * 1000
    for (const a of animations) {
      const t = Number(a.currentTime ?? 0) % loopMs
      const remaining = loopMs - t
      if (remaining > finishWithinMs) a.updatePlaybackRate(remaining / finishWithinMs)
    }
  }, [state, finishWithinMs])

  // Each loop ends on the resting arrow: stop there if the sync is over.
  const onIteration = React.useCallback(() => {
    if (!syncingRef.current) setRunning(false)
  }, [])

  return (
    <span
      className={`${styles.wrap} ${className}`.trim()}
      data-running={running ? 'true' : 'false'}
      aria-hidden="true"
    >
      <svg ref={svgRef} className={styles.svg} viewBox="0 0 40 40" fill="none">
        <path
          className={styles.stroke}
          d={STROKE_PATH}
          pathLength={1}
          onAnimationIteration={onIteration}
        />
        {/* Arrowhead halves ("Left" / "Right"), each pivoting on the tip at (20, 26) */}
        <path className={`${styles.half} ${styles.left}`} d="M13.5 19.71L20 26.07" />
        <path className={`${styles.half} ${styles.right}`} d="M26.36 19.71L19.86 26.07" />
      </svg>
    </span>
  )
}
