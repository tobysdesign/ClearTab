'use client'

import { Button, type ButtonProps } from './button'
import { AddIcon } from '@/components/icons'
import { cn } from '../../lib/utils'
import styles from './add-button.module.css'

interface AddButtonProps extends ButtonProps {
  tooltip?: string
}

export function AddButton({ tooltip, children, className, ...props }: AddButtonProps) {
  // The icon button wears the ActionBtn stroke (a #484848 ring), whether it's the
  // default "+" or a custom glyph (e.g. the countdown's edit pen).
  return (
    <Button
      size="icon"
      variant="ghost-icon"
      tooltipLabel={tooltip}
      className={cn(styles.addButton, className)}
      {...props}
    >
      {children || <AddIcon size={16} />}
    </Button>
  )
}
