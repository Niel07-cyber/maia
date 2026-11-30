import { cn } from '@/lib/utils'

/** MAIA's mark: a rail in cross-section (head, web and foot) on a hi-vis tile, the colour of
 * the vests and tags around a depot. The same drawing is the favicon. */
export function Avatar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-7 shrink-0', className)}>
      <rect width="32" height="32" rx="6" className="fill-hivis" />
      <path
        className="fill-hivis-foreground"
        d="M10 6.5c0-.83.67-1.5 1.5-1.5h9c.83 0 1.5.67 1.5 1.5v3.3c0 .62-.38 1.17-.95 1.4l-3.55 1.4v6.9l8.5 3.6V27H6v-3.9l8.5-3.6v-6.9l-3.55-1.4A1.5 1.5 0 0 1 10 9.8z"
      />
    </svg>
  )
}
