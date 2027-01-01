import styles from './ct-button.module.css'

export type CtButtonSize = 'sm' | 'md' | 'lg'
export type CtButtonTier = 'primary' | 'tertiary' | 'ghost' | 'danger' | 'success' | 'link'

/**
 * Class names for the shared button system (see ct-button.module.css): the local `.root` plus
 * readable global modifiers — `ct-btn ct-btn--md ct-btn--tertiary [ct-btn--icon]` — which are what
 * the styles key off, so editing them in DevTools restyles the button live.
 */
export function ctButton({
  size = 'md',
  tier = 'tertiary',
  icon = false,
}: { size?: CtButtonSize; tier?: CtButtonTier; icon?: boolean } = {}): string {
  return [styles.root, 'ct-btn', `ct-btn--${size}`, `ct-btn--${tier}`, icon ? 'ct-btn--icon' : '']
    .filter(Boolean)
    .join(' ')
}
