"use client"

import { useEffect } from "react"

/**
 * Ref-counted global signal: sets `[data-overlay-open]` on <html> while any
 * overlay surface (a mobile sheet or dock panel) is open.
 *
 * Why: shared, portaled popovers/menus/tooltips (Popover, SimpleDropdown,
 * Tooltip, the date pickers) can appear in EITHER z-index band — a date picker
 * opened from a widget (ground) vs. one opened from inside a task sheet
 * (overlay). They read the `--z-adaptive-*` tokens, which point at the ground
 * tier by default and flip to the overlay tier while this flag is set (see the
 * z-index scale in app/globals.css). In this app the scrim means you can't open
 * a ground popover while a sheet is up, and vice versa, so "a sheet is open"
 * fully determines which band a freshly-opened popover belongs to.
 */
let openCount = 0

function apply() {
  if (typeof document === "undefined") return
  const root = document.documentElement
  if (openCount > 0) root.setAttribute("data-overlay-open", "true")
  else root.removeAttribute("data-overlay-open")
}

/** Keep the overlay flag raised for as long as `active` is true. */
export function useOverlayOpen(active: boolean) {
  useEffect(() => {
    if (!active) return
    openCount += 1
    apply()
    return () => {
      openCount = Math.max(0, openCount - 1)
      apply()
    }
  }, [active])
}
