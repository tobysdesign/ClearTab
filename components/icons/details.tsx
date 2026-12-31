interface IconProps {
  size?: number
  className?: string
}

// Figma "Details": text lines (ClearTab Figma icon set, 20×20 grid)
export function DetailsIcon({ size = 20, className = "" }: IconProps) {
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
      <path d="M3.585 14.0608V13.0617H11.415V14.0608H3.585ZM3.585 10.4913V9.49208H16.415V10.4913H3.585ZM3.585 6.92146V5.92229H16.415V6.92146H3.585Z" fill="currentColor" />
    </svg>
  )
}
