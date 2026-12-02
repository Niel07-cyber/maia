import type { PendingAction } from '@/api'
import { Button } from '@/components/ui/button'

type Props = {
  actions: PendingAction[]
  busy: boolean
  onAnswer: (approved: boolean) => void
}

/** Styled like a lockout tag: nothing happens until a person signs it off. */
export function PendingCard({ actions, busy, onAnswer }: Props) {
  return (
    <section
      aria-label="Needs your confirmation"
      className="ml-9 overflow-hidden rounded-md border bg-card"
    >
      <div
        aria-hidden
        className="h-2 bg-[repeating-linear-gradient(-45deg,var(--hivis)_0_10px,var(--hivis-foreground)_10px_20px)]"
      />
      <div className="p-4 sm:p-5">
        <h2 className="font-display text-base font-semibold tracking-[-0.01em] text-ink">
          Needs your confirmation
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          MAIA changes nothing until you confirm.
        </p>
        <ul className="mt-4 space-y-2">
          {actions.map((action, index) => (
            <li key={index} className="border-l-2 border-hivis bg-muted/60 px-3 py-2 text-[15px]">
              {action.description}
            </li>
          ))}
        </ul>
        <div className="mt-5 flex gap-2">
          <Button
            disabled={busy}
            onClick={() => onAnswer(true)}
            className="sweep h-11 rounded-[10px] bg-hivis px-5 text-[14.5px] text-hivis-foreground [--sweep-fg:var(--background)] [--sweep:var(--foreground)] hover:bg-hivis"
          >
            Confirm
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onAnswer(false)}
            className="sweep h-11 rounded-[10px] px-5 text-[14.5px] [--sweep-fg:var(--foreground)] [--sweep:var(--secondary)] hover:bg-transparent dark:hover:bg-transparent"
          >
            Cancel
          </Button>
        </div>
      </div>
    </section>
  )
}
