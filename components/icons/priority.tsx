interface IconProps {
  size?: number
  className?: string
}

// Figma "IsPriority": outlined priority label (ClearTab Figma icon set, 20×20 grid)
export function PriorityIcon({ size = 20, className = "" }: IconProps) {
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
      <path d="M2.41667 15.5833L6.70833 10L2.41667 4.40875H12.1138C12.321 4.40875 12.5173 4.45278 12.7027 4.54083C12.8881 4.62903 13.0492 4.75965 13.1858 4.93271L17.0833 10L13.194 15.0592C13.0572 15.2324 12.896 15.363 12.7106 15.451C12.5252 15.5392 12.329 15.5833 12.1219 15.5833H2.41667ZM4.58333 14.5H12.1298C12.1726 14.5 12.21 14.492 12.2421 14.476C12.274 14.4599 12.3034 14.4358 12.3302 14.4038L15.7292 10L12.3302 5.58812C12.3034 5.55604 12.274 5.53201 12.2421 5.51604C12.21 5.50007 12.1726 5.49208 12.1298 5.49208H4.58333L8.0625 10L4.58333 14.5Z" fill="currentColor" />
    </svg>
  )
}
