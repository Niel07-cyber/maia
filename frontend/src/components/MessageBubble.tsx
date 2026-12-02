import { Mic } from 'lucide-react'
import Markdown from 'react-markdown'

import type { ToolEvent, ToolStart } from '@/api'
import { activityLabel } from '@/lib/activity'
import { Avatar } from '@/components/Avatar'
import { cn } from '@/lib/utils'

export type Message = {
  id: number
  role: 'user' | 'assistant' | 'notice'
  text: string
  events?: ToolEvent[]
  voice?: boolean // the technician spoke it: shown so they can check what was understood
}

const TOOL_LABELS: Record<string, string> = {
  search_manual: 'Searched the manual',
  get_asset: 'Looked up the asset',
  check_stock: 'Checked stock',
  log_step: 'Logged a step',
  create_work_order: 'Work order',
  reserve_parts: 'Reserved parts',
  generate_shift_report: 'Shift report',
}

function eventLabel(event: ToolEvent): string {
  const name = TOOL_LABELS[event.name] ?? event.name
  if (event.confirmed === false) return `${name} declined`
  if (!event.ok) return `${name} failed`
  return event.confirmed ? `${name} confirmed` : name
}

function eventLamp(event: ToolEvent): string {
  if (event.confirmed === false || !event.ok) return 'bg-signal-red'
  return event.confirmed ? 'bg-hivis' : 'bg-signal-green'
}

/** Repeated tools read as one line ("Logged 5 steps"), not a row of identical labels. */
function groupEvents(events: ToolEvent[]): { label: string; lamp: string }[] {
  const groups: { label: string; lamp: string; event: ToolEvent; count: number }[] = []
  for (const event of events) {
    const label = eventLabel(event)
    const last = groups.at(-1)
    if (last && last.label === label) last.count += 1
    else groups.push({ label, lamp: eventLamp(event), event, count: 1 })
  }
  return groups.map(({ label, lamp, event, count }) => ({
    lamp,
    label:
      count === 1
        ? label
        : event.name === 'log_step' && label === TOOL_LABELS.log_step
          ? `Logged ${count} steps`
          : `${label} ×${count}`,
  }))
}

const MARKDOWN = cn(
  'text-[15px] leading-relaxed',
  '[&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_p]:my-2.5',
  '[&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_li]:my-1 [&_li]:marker:text-muted-foreground [&_strong]:font-semibold [&_strong]:text-ink',
  '[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.875em]',
  '[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-semibold',
  '[&_blockquote]:border-l-2 [&_blockquote]:border-hivis [&_blockquote]:pl-3',
)

/** Shown while MAIA works and has not started writing yet: what it is doing right now. */
export function Activity({ label }: { label: string }) {
  return (
    <p role="status" className="shimmer-text text-sm font-medium">
      {label}…
    </p>
  )
}

export function MessageBubble({
  message,
  working = false,
  activity = null,
}: {
  message: Message
  working?: boolean // the reply is still being written
  activity?: ToolStart | null // the tool running now; null while the model thinks
}) {
  if (message.role === 'notice') {
    return (
      <p className="flex items-center gap-3 kicker before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        {message.text}
      </p>
    )
  }

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[80%] rounded-lg bg-secondary px-4 py-2.5 text-[15px] whitespace-pre-wrap text-secondary-foreground">
          {message.voice && (
            <Mic
              className="-mt-0.5 mr-1.5 inline size-3.5 opacity-70"
              aria-label="Spoken"
              role="img"
            />
          )}
          {message.text}
        </p>
      </div>
    )
  }

  return (
    <div className="flex gap-3">
      <Avatar className="mt-0.5 size-6" />
      <div className="min-w-0 flex-1 space-y-2">
        {message.events && message.events.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1" aria-label="Tools used">
            {groupEvents(message.events).map(({ label, lamp }, index) => (
              <li
                key={index}
                className="flex items-center gap-1.5 tabular-nums text-xs text-muted-foreground"
              >
                <span className={cn('size-1.5 rounded-full', lamp)} aria-hidden />
                {label}
              </li>
            ))}
          </ul>
        )}
        {message.text ? (
          <div className={cn('text-foreground', MARKDOWN)}>
            <Markdown>{message.text}</Markdown>
          </div>
        ) : (
          working && (
            <div className="flex min-h-6 items-center">
              <Activity label={activityLabel(activity)} />
            </div>
          )
        )}
      </div>
    </div>
  )
}
