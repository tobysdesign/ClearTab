'use client'

import * as React from 'react'
import {
  MoreVertIcon,
  CloseIcon,
  AddIcon,
  VoiceIcon,
  ArrowDownIcon,
} from '@/components/icons'
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from './tooltip'
import { ctButton } from '../button/ct-button'

export type ActionButtonVariant = 'more' | 'close' | 'add' | 'voice' | 'done'

interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Which glyph the circular button shows. */
  variant?: ActionButtonVariant
  /** Force the pressed/active styling (e.g. while the menu it triggers is open). */
  active?: boolean
  /** Tooltip label (Figma "Shortcut" tooltip). Also used as the aria-label. */
  label?: string
  /** Keyboard hint shown after the label, e.g. "esc". */
  shortcut?: React.ReactNode
  /** 'tertiary' (default): dark bordered disc. 'primary': light filled disc (e.g. Done). */
  tone?: 'tertiary' | 'primary'
}

const GLYPHS: Record<ActionButtonVariant, React.ReactNode> = {
  more: <MoreVertIcon size={14} />,
  close: <CloseIcon size={20} />,
  add: <AddIcon size={20} />,
  voice: <VoiceIcon size={20} />,
  done: <ArrowDownIcon size={20} />,
}

/**
 * The circular icon button from Figma (Tertiary Button · icon only): a 40px bordered disc with
 * Default / Hover / Pressed states, shared by more (⋮), close (✕), add (+), voice (speech to
 * text) and done (↓). Works as a SimpleDropdown trigger — pass `active` while its menu is open.
 * Pass `label` (and optionally `shortcut`) for the Figma tooltip.
 */
export const ActionButton = React.forwardRef<HTMLButtonElement, ActionButtonProps>(
  function ActionButton(
    { variant = 'more', active = false, label, shortcut, tone = 'tertiary', className, children, ...props },
    ref,
  ) {
    const button = (
      <button
        ref={ref}
        type="button"
        aria-label={props['aria-label'] ?? label}
        className={`${ctButton({ tier: tone === 'primary' ? 'primary' : 'tertiary', icon: true })} ${className ?? ''}`.trim()}
        data-state={active ? 'pressed' : undefined}
        {...props}
      >
        {children ?? GLYPHS[variant]}
      </button>
    )
    if (!label) return button
    return (
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="bottom">
          {label}
          {shortcut ? <TooltipShortcut>{shortcut}</TooltipShortcut> : null}
        </TooltipContent>
      </Tooltip>
    )
  },
)
