/** The four-square Microsoft mark, drawn inline (no external image). */
export function MicrosoftLogo({ size = 20 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect x="0" y="0" width="9.5" height="9.5" fill="#F25022" />
      <rect x="10.5" y="0" width="9.5" height="9.5" fill="#7FBA00" />
      <rect x="0" y="10.5" width="9.5" height="9.5" fill="#00A4EF" />
      <rect x="10.5" y="10.5" width="9.5" height="9.5" fill="#FFB900" />
    </svg>
  )
}
