// LawFirm OS AI mark: geometric scales of justice. Stands in for every "AI"
// moment in place of generic sparkles, robots or brains. Drawn on lucide's
// 24px grid with the same stroke model, so it inherits size, color and
// stroke width exactly like the icons around it.
import { forwardRef, type SVGProps } from 'react'

type MarkProps = SVGProps<SVGSVGElement> & { strokeWidth?: number | string }

export const ScalesMark = forwardRef<SVGSVGElement, MarkProps>(({ strokeWidth = 1.5, ...props }, ref) => (
  <svg
    ref={ref}
    xmlns="http://www.w3.org/2000/svg"
    width={24}
    height={24}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    {...props}
  >
    {/* finial */}
    <path d="M12 2.25 13.2 3.45 12 4.65 10.8 3.45Z" />
    {/* column and beam */}
    <path d="M12 4.65V19" />
    <path d="M4.75 7h14.5" />
    {/* hangers */}
    <path d="M4.75 7 2.5 13M4.75 7 7 13" />
    <path d="M19.25 7 17 13M19.25 7 21.5 13" />
    {/* pans */}
    <path d="M2 13h5.5a2.75 2.75 0 0 1-5.5 0Z" />
    <path d="M16.5 13H22a2.75 2.75 0 0 1-5.5 0Z" />
    {/* plinth */}
    <path d="M9.75 19h4.5M7.75 21.5h8.5" />
  </svg>
))
ScalesMark.displayName = 'ScalesMark'

// The firm's seal: a shield in champagne line work around a serif K.
export function Seal({ className }: { className?: string }) {
  return (
    <span className={`relative inline-flex h-10 w-9 shrink-0 items-center justify-center text-gold ${className ?? ''}`} aria-hidden>
      <svg viewBox="0 0 36 40" className="absolute inset-0 h-full w-full">
        <path
          d="M18 1.8 L33 6.6 V18.5 C33 28 26.8 34.6 18 38.2 C9.2 34.6 3 28 3 18.5 V6.6 Z"
          fill="hsl(var(--gold) / 0.12)"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
      <span className="relative -mt-0.5 font-display text-[19px] font-semibold leading-none">L</span>
    </span>
  )
}
