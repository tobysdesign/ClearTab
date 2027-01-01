'use client'

import { Button, type ButtonProps } from './button'
import { AddIcon } from '@/components/icons'

interface AddButtonProps extends ButtonProps {
  tooltip?: string
}

export function AddButton({ tooltip, children, className, ...props }: AddButtonProps) {
  // A Figma Tertiary icon disc (ct-btn ct-btn--md ct-btn--tertiary ct-btn--icon), whether it's
  // the default "+" or a custom glyph (e.g. the countdown's edit pen).
  return (
    <Button
      size="icon"
      variant="secondary"
      tooltipLabel={tooltip}
      className={className}
      {...props}
    >
      {children || <AddIcon size={16} />}
    </Button>
  )
}
