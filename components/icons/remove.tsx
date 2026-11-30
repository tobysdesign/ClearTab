interface IconProps {
  size?: number
  className?: string
}

// Material "remove" (minus) glyph
export function RemoveIcon({ size = 18, className = "" }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.75 9.75V8.25H14.25V9.75H3.75Z" fill="currentColor" />
    </svg>
  )
}
