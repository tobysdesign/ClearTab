interface IconProps {
  size?: number
  className?: string
}

// Figma "DownArrow": done / close (ClearTab Figma icon set, 20×20 grid)
export function ArrowDownIcon({ size = 20, className = "" }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path d="M9.3 3V14.3185L3.9835 9.00203L3 10L10 17L17 10L16.0165 9.00203L10.7 14.3185V3H9.3Z" fill="currentColor" />
    </svg>
  )
}
