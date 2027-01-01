'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@cleartab/ui'
import { ActionButton } from '@/components/ui/action-button'
import { SyncIcon } from '@/components/ui/sync-icon'
import { PriorityPill } from '@/components/ui/priority-pill'
import { DueByPill } from '@/components/ui/due-by-pill'
import styles from './style-guide.module.css'

type Variant =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'destructive'
  | 'success'
  | 'link'
  | 'default'
  | 'outline'
  | 'ghost'
  | 'ghost-icon'
  | 'white'
type Size = 'sm' | 'default' | 'lg' | 'icon'

/** rgb()/rgba() -> #HEX, transparent, or kept rgba() when translucent. */
function toColor(c: string): string {
  const m = c.match(/rgba?\(([^)]+)\)/)
  if (!m) return c
  const p = m[1].split(',').map((s) => s.trim())
  const a = p[3] !== undefined ? parseFloat(p[3]) : 1
  if (a === 0) return 'transparent'
  if (a < 1) return `rgba(${p[0]}, ${p[1]}, ${p[2]}, ${a})`
  return ('#' + [p[0], p[1], p[2]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')).toUpperCase()
}

interface Measured {
  padding: string
  h: number
  radius: string
  color: string
  bg: string
  on: string
}

/** The background actually behind a button: nearest ancestor with a real fill
    (a gradient reports as "gradient"). This is what a transparent tertiary/ghost
    button visually picks up — the reason the same ⋮ looks different on a modal
    (#141416) vs a widget (a darker gradient). */
function nearestBg(el: Element): string {
  let p = el.parentElement
  while (p) {
    const s = getComputedStyle(p)
    const c = toColor(s.backgroundColor)
    if (c !== 'transparent') return c
    if (s.backgroundImage !== 'none') return 'gradient'
    p = p.parentElement
  }
  return 'transparent'
}

function Spec({
  variant,
  size,
  label,
  content,
}: {
  variant: Variant
  size?: Size
  label: string
  content: ReactNode
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const [m, setM] = useState<Measured | null>(null)

  useEffect(() => {
    const el = wrap.current?.querySelector('button')
    if (!el) return
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    let bg = toColor(cs.backgroundColor)
    if (bg === 'transparent' && cs.backgroundImage !== 'none') bg = 'gradient'
    setM({
      padding: cs.padding === '0px' ? '0' : cs.padding,
      h: Math.round(r.height),
      radius: cs.borderRadius,
      color: toColor(cs.color),
      bg,
      on: nearestBg(el),
    })
  }, [])

  return (
    <div className={styles.item}>
      <div ref={wrap}>
        <Button variant={variant} size={size}>
          {content}
        </Button>
      </div>
      <span className={styles.label}>{label}</span>
      {m && (
        <dl className={styles.spec}>
          <div>
            <dt>padding</dt>
            <dd>{m.padding}</dd>
          </div>
          <div>
            <dt>height</dt>
            <dd>{m.h}px</dd>
          </div>
          <div>
            <dt>radius</dt>
            <dd>{m.radius}</dd>
          </div>
          <div>
            <dt>text</dt>
            <dd>{m.color}</dd>
          </div>
          <div>
            <dt>bg</dt>
            <dd>{m.bg}</dd>
          </div>
          <div>
            <dt>on</dt>
            <dd>{m.on}</dd>
          </div>
        </dl>
      )}
    </div>
  )
}

export default function StyleGuidePage() {
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Button system</h1>
      <p className={styles.sub}>
        Every button is <code>ct-btn</code> + a size (<code>ct-btn--sm</code> 34 / <code>--md</code> 40 /{' '}
        <code>--lg</code> 44) + a tier (<code>ct-btn--primary</code> / <code>--tertiary</code> /{' '}
        <code>--ghost</code> / <code>--danger</code> / <code>--success</code> / <code>--link</code>), plus{' '}
        <code>ct-btn--icon</code> for icon-only. The styles key off these classes, so editing them in
        DevTools restyles the button live. Pills: <code>ct-pill</code> + <code>data-state</code>. Specs
        measured live from the rendered button.
      </p>

      <section className={styles.section}>
        <h2 className={styles.heading}>Tiers (the system)</h2>
        <div className={styles.row}>
          <Spec variant="primary" label="primary" content="Primary" />
          <Spec variant="secondary" label="secondary" content="Secondary" />
          <Spec variant="tertiary" label="tertiary" content="Tertiary" />
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Sizes</h2>
        {/* All one tier (secondary) so this row shows only size differences.
            Icon size lives in its own section below, with the real variants. */}
        <div className={styles.row}>
          <Spec variant="secondary" size="sm" label="sm" content="Small" />
          <Spec variant="secondary" label="default" content="Default" />
          <Spec variant="secondary" size="lg" label="lg" content="Large" />
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Icon buttons (as used in the app)</h2>
        {/* The exact square icon buttons the app renders, each with its real
            variant — so the guide and the app read identically. */}
        <div className={styles.row}>
          <Spec variant="ghost-icon" size="icon" label="⋮ more actions · ghost-icon → tertiary" content="⋮" />
          <Spec variant="secondary" size="icon" label="add · secondary" content="+" />
          <Spec variant="destructive" size="icon" label="delete · destructive" content="×" />
        </div>
      </section>

      <ActionButtonsSection />

      <section className={styles.section}>
        <h2 className={styles.heading}>Surfaces — the bg a button sits on</h2>
        <p className={styles.note}>
          Tertiary / ghost buttons (the ⋮) are transparent, so they show the container
          behind them. The same ⋮ therefore looks different on each surface — this is why
          tasks &amp; other modals can read darker. Each panel below is a real app surface.
        </p>
        <div className={styles.surfaces}>
          <div className={`${styles.surface} ${styles.surfaceModal}`}>
            <span className={styles.surfaceName}>Modal card · dock-panel / sheet · #141416</span>
            <div className={styles.surfaceRow}>
              <Spec variant="ghost-icon" size="icon" label="⋮ ghost-icon" content="⋮" />
              <Spec variant="secondary" label="secondary" content="Button" />
            </div>
          </div>
          <div className={`${styles.surface} ${styles.surfaceWidget}`}>
            <span className={styles.surfaceName}>Widget surface · .widget-background gradient (darker)</span>
            <div className={styles.surfaceRow}>
              <Spec variant="ghost-icon" size="icon" label="⋮ ghost-icon" content="⋮" />
              <Spec variant="secondary" label="secondary" content="Button" />
            </div>
          </div>
          <div className={`${styles.surface} ${styles.surfaceApp}`}>
            <span className={styles.surfaceName}>Dashboard · #0a0a0b</span>
            <div className={styles.surfaceRow}>
              <Spec variant="ghost-icon" size="icon" label="⋮ ghost-icon" content="⋮" />
              <Spec variant="secondary" label="secondary" content="Button" />
            </div>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Semantic</h2>
        <div className={styles.row}>
          <Spec variant="destructive" label="destructive" content="Destructive" />
          <Spec variant="success" label="success" content="Success" />
          <Spec variant="link" label="link" content="Link" />
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Legacy names → tier (auto-aliased)</h2>
        <div className={styles.row}>
          <Spec variant="default" label="default → secondary" content="default" />
          <Spec variant="outline" label="outline → secondary" content="outline" />
          <Spec variant="ghost" label="ghost → tertiary" content="ghost" />
          <Spec variant="ghost-icon" label="ghost-icon → tertiary" content="ghost-icon" />
          <Spec variant="white" label="white → primary" content="white" />
        </div>
      </section>
    </div>
  )
}

/** Figma "Action button examples · Tertiary" + "Loading / Syncing" + the toggle pills. */
function ActionButtonsSection() {
  const [syncing, setSyncing] = useState(false)
  const [priority, setPriority] = useState(false)
  const [due, setDue] = useState<Date | undefined>(undefined)
  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>Action buttons, tooltips &amp; sync (Figma)</h2>
      <div className={styles.row}>
        <ActionButton variant="add" label="Add note" />
        <ActionButton variant="close" label="Close" shortcut="esc" />
        <ActionButton variant="more" label="More actions" />
        <ActionButton variant="voice" label="Speech to text" />
        <ActionButton variant="done" label="Done" shortcut="⌘ ↵" />
        <ActionButton label={syncing ? 'Saving…' : 'Done'} onClick={() => setSyncing((v) => !v)}>
          <SyncIcon state={syncing ? 'syncing' : 'idle'} />
        </ActionButton>
        <span className={styles.label}>← click to toggle the save spinner</span>
      </div>
      <div className={styles.row}>
        <PriorityPill active={priority} onChange={setPriority} />
        <DueByPill date={due} onSelect={setDue} />
      </div>
    </section>
  )
}
