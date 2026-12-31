interface IconProps {
  size?: number
  className?: string
}

// Material "calendar_month" glyph (ClearTab Figma: due date more than a week out)
export function CalendarMonthIcon({ size = 20, className = "" }: IconProps) {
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
      <path d="M9.36292 12.0473V10.7733H10.6371V12.0473H9.36292ZM6.11292 12.0473V10.7733H7.38708V12.0473H6.11292ZM12.6129 12.0473V10.7733H13.8871V12.0473H12.6129ZM9.36292 14.9831V13.7092H10.6371V14.9831H9.36292ZM6.11292 14.9831V13.7092H7.38708V14.9831H6.11292ZM12.6129 14.9831V13.7092H13.8871V14.9831H12.6129ZM3.56813 17.415V4.55125H6.72833V2.45521H7.75958V4.55125H12.2725V2.45521H13.2717V4.55125H16.4319V17.415H3.56813ZM4.56729 16.4158H15.4327V9.29H4.56729V16.4158ZM4.56729 8.29083H15.4327V5.55042H4.56729V8.29083Z" fill="currentColor" />
    </svg>
  )
}
