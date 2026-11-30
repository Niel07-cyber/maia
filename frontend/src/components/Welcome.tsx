import { Chevron } from '@/components/Chevron'

import { cn } from '@/lib/utils'

/** The procedures in the RV-200 manual, laid out like the job board in a depot office. */
const JOBS = [
  {
    code: 'PROC-BRK-01',
    title: 'Brake pad inspection',
    where: 'RV200-014 · bogie B2',
    interval: 'Weekly',
    text: "I'm starting the brake pad inspection on bogie B2 of RV200-014.",
  },
  {
    code: 'PROC-PAN-03',
    title: 'Pantograph carbon strip',
    where: 'RV200-027 · roof',
    interval: 'Weekly',
    text: 'I need to check the pantograph carbon strip on RV200-027.',
  },
  {
    code: 'PROC-WHL-02',
    title: 'Wheel flange inspection',
    where: 'RV200-027 · wheelset 3',
    interval: 'Monthly',
    text: 'Wheel flange inspection on wheelset 3 of RV200-027, please.',
  },
  {
    code: 'PROC-BAT-04',
    title: 'Battery box check',
    where: 'RV200-014 · 110 V box',
    interval: 'Monthly',
    text: 'Time for the monthly battery box check on RV200-014.',
  },
  {
    code: 'PROC-DOR-05',
    title: 'Door function test',
    where: 'RV200-027 · door 1',
    interval: 'Weekly',
    text: "I'm testing passenger door 1 on RV200-027.",
  },
]

const QUESTIONS = [
  'What do I need to wear before working under the train?',
  'When does a vehicle have to be withdrawn from service?',
]

export function Welcome({
  disabled,
  onPick,
}: {
  disabled: boolean
  onPick: (text: string) => void
}) {
  return (
    <div className="pt-2 sm:pt-8">
      <h2 className="font-display text-[28px] leading-[1.08] font-semibold tracking-[-0.03em] text-ink sm:text-[34px]">
        Pick a job, or tell MAIA what you're working on.
      </h2>
      <p className="mt-3 max-w-xl text-[15.5px] leading-relaxed text-muted-foreground">
        It works from the RV-200 manual, logs every step and reading, and asks you before it opens a
        work order or reserves a part.
      </p>

      <section aria-labelledby="jobs-heading" className="mt-8">
        <h3 id="jobs-heading" className="mb-2 kicker">
          Procedures
        </h3>
        <ul className="divide-y overflow-hidden rounded-md border bg-card">
          {JOBS.map((job) => (
            <li key={job.code}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(job.text)}
                className={cn(
                  'group grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 px-4 py-3 text-left',
                  'sm:grid-cols-[7.5rem_1fr_auto_auto]',
                  'transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50',
                )}
              >
                <span className="col-span-2 text-xs font-medium tracking-[0.02em] text-muted-foreground tabular-nums sm:col-span-1">
                  {job.code}
                </span>
                <span>
                  <span className="block font-display text-base font-medium tracking-[-0.01em] text-ink">
                    {job.title}
                  </span>
                  <span className="block tabular-nums text-xs text-muted-foreground">
                    {job.where}
                  </span>
                </span>
                <span className="hidden tabular-nums text-xs text-muted-foreground sm:block">
                  {job.interval}
                </span>
                <span className="sweep grid size-9 place-items-center rounded-full border bg-background text-ink">
                  <Chevron className="size-[18px]" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="questions-heading" className="mt-6">
        <h3 id="questions-heading" className="mb-2 kicker">
          Or ask
        </h3>
        <ul className="space-y-1">
          {QUESTIONS.map((question) => (
            <li key={question}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(question)}
                className="text-left text-[15px] text-ink underline decoration-border underline-offset-4 transition-colors outline-none hover:decoration-ink focus-visible:decoration-ring disabled:opacity-50"
              >
                {question}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
