import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import {
  ApiError,
  confirmPending,
  createSession,
  resetDemo,
  sendMessage,
  type ChatReply,
  transcribe,
  type PendingAction,
  type ToolStart,
  type TurnHandlers,
} from '@/api'
import { Mic, Moon, PanelLeft, RotateCcw, Square, Sun, Volume2, VolumeX, X } from 'lucide-react'

import { BenchmarkPage } from '@/benchmark/BenchmarkPage'
import { Avatar } from '@/components/Avatar'
import { SendArrow } from '@/components/Chevron'
import { Activity, MessageBubble, type Message } from '@/components/MessageBubble'
import { PendingCard } from '@/components/PendingCard'
import { Welcome } from '@/components/Welcome'
import { WorkspacePanel } from '@/components/WorkspacePanel'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { canRecord, canSpeak, speak, stopSpeaking, useReadAloud, useRecorder } from '@/lib/speech'
import { useTheme } from '@/lib/theme'
import { applyEvents, EMPTY_WORKSPACE, type Workspace } from '@/lib/workspace'

let nextId = 1

type View = 'assistant' | 'benchmark'

// The view lives in the URL hash, so the benchmark page has a link of its own.
function currentView(): View {
  return window.location.hash === '#benchmark' ? 'benchmark' : 'assistant'
}

export default function App() {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [pending, setPending] = useState<PendingAction[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [streamingId, setStreamingId] = useState<number | null>(null) // reply being written
  const [activity, setActivity] = useState<ToolStart | null>(null) // tool running in that reply
  const [transcribing, setTranscribing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [workspace, setWorkspace] = useState<Workspace>(EMPTY_WORKSPACE)
  const [view, setView] = useState<View>(currentView)
  const [theme, toggleTheme] = useTheme()
  const [jobOpen, setJobOpen] = useState(false)
  const [readAloud, toggleReadAloud] = useReadAloud()
  const recorder = useRecorder()
  const jobItems = workspace.steps.length + workspace.workOrders.length
  const [voice] = useState(() => ({ record: canRecord(), speak: canSpeak() }))
  const endRef = useRef<HTMLDivElement>(null)
  const started = useRef(false)

  useEffect(() => {
    const onHashChange = () => setView(currentView())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => {
    if (!jobOpen) return
    const onKey = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && setJobOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [jobOpen])

  useEffect(() => {
    // Follow the conversation, but leave the welcome screen at the top.
    if (messages.length > 0) endRef.current?.scrollIntoView?.({ behavior: 'smooth' })
  }, [messages, pending])

  function add(message: Omit<Message, 'id'>) {
    setMessages((current) => [...current, { ...message, id: nextId++ }])
  }

  function update(id: number, change: (message: Message) => Message) {
    setMessages((current) =>
      current.map((message) => (message.id === id ? change(message) : message)),
    )
  }

  /** Run one agent turn, showing each tool and the reply text as they arrive. */
  async function turn(request: (handlers: TurnHandlers) => Promise<ChatReply>) {
    const id = nextId++
    setMessages((current) => [...current, { id, role: 'assistant', text: '', events: [] }])
    setStreamingId(id)
    setActivity(null)
    try {
      const reply = await request({
        onToolStart: setActivity,
        onTool: (event) => {
          setActivity(null) // back to thinking until the next tool or the reply
          update(id, (message) => ({ ...message, events: [...(message.events ?? []), event] }))
          setWorkspace((current) => applyEvents(current, [event]))
        },
        onText: (delta) => update(id, (message) => ({ ...message, text: message.text + delta })),
      })
      // The full reply replaces the streamed pieces (which may include text the model wrote
      // before calling a tool).
      update(id, (message) => ({ ...message, text: reply.text, events: reply.events }))
      if (readAloud) {
        const confirm = reply.pending.map((action) => `Please confirm: ${action.description}.`)
        speak([reply.text, ...confirm].join('\n'))
      }
      setPending(reply.pending)
    } catch (caught) {
      // Keep whatever already arrived; drop the reply if nothing did.
      setMessages((current) =>
        current.filter((m) => m.id !== id || m.text !== '' || (m.events ?? []).length > 0),
      )
      throw caught
    } finally {
      setStreamingId(null)
      setActivity(null)
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Cannot reach the MAIA server.')
    } finally {
      setBusy(false)
    }
  }

  function startSession() {
    run(async () => {
      setSessionId(await createSession())
    })
  }

  function send(text: string) {
    const trimmed = text.trim()
    if (!trimmed || !sessionId || busy) return
    add({ role: 'user', text: trimmed })
    setInput('')
    run(() => turn((handlers) => sendMessage(sessionId, trimmed, handlers)))
  }

  async function toggleRecording() {
    if (!sessionId || busy) return
    if (!recorder.recording) {
      stopSpeaking() // do not record MAIA's own voice
      try {
        await recorder.start()
      } catch {
        setError('The microphone is not available. Allow it in your browser, or type instead.')
      }
      return
    }
    const audio = await recorder.stop()
    run(async () => {
      setTranscribing(true)
      const text = await transcribe(audio).finally(() => setTranscribing(false))
      add({ role: 'user', text, voice: true })
      await turn((handlers) => sendMessage(sessionId, text, handlers))
    })
  }

  function answer(approved: boolean) {
    if (!sessionId) return
    add({ role: 'notice', text: approved ? 'You confirmed.' : 'You cancelled.' })
    run(() => turn((handlers) => confirmPending(sessionId, approved, handlers)))
  }

  function reset() {
    run(async () => {
      await resetDemo()
      setMessages([])
      setPending([])
      setWorkspace(EMPTY_WORKSPACE)
      setSessionId(await createSession())
    })
  }

  useEffect(() => {
    // React runs effects twice in development; only start one session.
    if (started.current) return
    started.current = true
    startSession()
  }, [])

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    send(input)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send(input)
    }
  }

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-background px-3 sm:px-6">
        <div className="flex items-center gap-2 sm:gap-3">
          {view === 'assistant' && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setJobOpen(true)}
              aria-label="Open job overview"
              aria-expanded={jobOpen}
              className="relative -ml-1 lg:hidden"
            >
              <PanelLeft aria-hidden />
              {jobItems > 0 && (
                <span className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-hivis tabular-nums text-[10px] font-medium text-hivis-foreground">
                  {jobItems}
                </span>
              )}
            </Button>
          )}
          <Avatar className="size-7" />
          <h1 className="hidden font-display text-lg leading-none font-semibold tracking-[-0.03em] text-ink min-[420px]:block">
            MAIA
          </h1>
          <span className="hidden border-l pl-3 text-sm text-muted-foreground md:block">
            RV-200 maintenance assistant
          </span>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <nav
            aria-label="Pages"
            className="mr-1 flex h-14 items-stretch gap-3 text-sm sm:mr-3 sm:gap-4"
          >
            {(
              [
                ['assistant', 'Assistant', '#'],
                ['benchmark', 'Benchmark', '#benchmark'],
              ] as const
            ).map(([id, label, href]) => (
              <a
                key={id}
                href={href}
                aria-current={view === id ? 'page' : undefined}
                className={cn(
                  'flex items-center border-b-2 pt-0.5 font-display font-medium tracking-[-0.005em] transition-colors outline-none focus-visible:text-ink',
                  view === id
                    ? 'border-hivis text-ink'
                    : 'border-transparent text-muted-foreground hover:text-ink',
                )}
              >
                {label}
              </a>
            ))}
          </nav>
          {view === 'assistant' && voice.speak && (
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleReadAloud}
              aria-pressed={readAloud}
              aria-label="Read replies aloud"
              title={readAloud ? 'Reading replies aloud' : 'Read replies aloud'}
            >
              {readAloud ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to night shift mode'}
            title={theme === 'dark' ? 'Light mode' : 'Night shift mode'}
          >
            {theme === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
          </Button>
          {view === 'assistant' && (
            <Button
              variant="ghost"
              size="sm"
              onClick={reset}
              disabled={busy}
              aria-label="Reset demo"
              title="Reset the demo data"
            >
              <RotateCcw aria-hidden />
              <span className="hidden sm:inline">Reset</span>
            </Button>
          )}
        </div>
      </header>

      {view === 'benchmark' ? (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <BenchmarkPage />
        </main>
      ) : (
        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="flex min-h-0 flex-col">
            <main className="flex-1 overflow-y-auto" aria-live="polite">
              <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
                {messages.length === 0 && <Welcome disabled={!sessionId || busy} onPick={send} />}
                {messages.map((message) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    working={message.id === streamingId}
                    activity={message.id === streamingId ? activity : null}
                  />
                ))}
                {pending.length > 0 && (
                  <PendingCard actions={pending} busy={busy} onAnswer={answer} />
                )}
                {busy && streamingId === null && (
                  <div className="flex items-center gap-3">
                    <Avatar />
                    <Activity label={transcribing ? 'Writing down what you said' : 'Working'} />
                  </div>
                )}
                {error && (
                  <p
                    role="alert"
                    className="rounded-md border border-destructive/30 bg-card px-4 py-3 text-sm text-destructive"
                  >
                    {error}
                  </p>
                )}
                <div ref={endRef} />
              </div>
            </main>

            <form onSubmit={onSubmit} className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-6">
              <div className="flex items-end gap-2 rounded-lg border bg-card p-1.5 shadow-xs transition-colors focus-within:border-muted-foreground/60">
                <label htmlFor="message" className="sr-only">
                  Message
                </label>
                <Textarea
                  id="message"
                  rows={1}
                  maxLength={2000}
                  placeholder={
                    recorder.recording
                      ? 'Listening… tap the red button when you have finished.'
                      : pending.length > 0
                        ? 'Or reply instead of confirming…'
                        : 'Message MAIA…'
                  }
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={onKeyDown}
                  disabled={!sessionId}
                  className="max-h-40 min-h-10 resize-none border-0 bg-transparent text-[15px] shadow-none focus-visible:ring-0 md:text-[15px] dark:bg-transparent"
                />
                {voice.record && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={toggleRecording}
                    disabled={!sessionId || busy}
                    aria-pressed={recorder.recording}
                    aria-label={recorder.recording ? 'Stop and send' : 'Speak instead of typing'}
                    title={recorder.recording ? 'Stop and send' : 'Speak'}
                    className={cn(
                      'sweep size-10 shrink-0 rounded-full',
                      recorder.recording &&
                        'border-signal-red bg-signal-red text-white hover:bg-signal-red/90 hover:text-white motion-safe:animate-pulse',
                    )}
                  >
                    {recorder.recording ? (
                      <Square className="fill-current" aria-hidden />
                    ) : (
                      <Mic aria-hidden />
                    )}
                  </Button>
                )}
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Send"
                  className="sweep size-10 shrink-0 rounded-full"
                  disabled={!input.trim() || !sessionId || busy}
                >
                  <SendArrow className="size-[18px]" />
                </Button>
              </div>
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Demo with fictional data. Always follow your site's real procedures.
              </p>
            </form>
          </section>

          <WorkspacePanel workspace={workspace} className="hidden border-l lg:block" />
        </div>
      )}

      {/* On phones and tablets the job overview slides in from the side, like a chat app's
          sidebar. Closed, it is inert: hidden from screen readers and the keyboard. */}
      <div className={cn('fixed inset-0 z-40 lg:hidden', !jobOpen && 'pointer-events-none')}>
        <div
          aria-hidden
          onClick={() => setJobOpen(false)}
          className={cn(
            'absolute inset-0 bg-black/40 transition-opacity motion-reduce:transition-none',
            jobOpen ? 'opacity-100' : 'opacity-0',
          )}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Job overview"
          aria-hidden={!jobOpen}
          inert={!jobOpen}
          className={cn(
            'absolute inset-y-0 left-0 flex w-[85%] max-w-sm flex-col bg-card shadow-xl transition-transform duration-200 motion-reduce:transition-none',
            jobOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 className="font-display text-sm font-semibold text-ink">Job overview</h2>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setJobOpen(false)}
              aria-label="Close job overview"
            >
              <X aria-hidden />
            </Button>
          </div>
          {jobOpen && <WorkspacePanel workspace={workspace} className="min-h-0 flex-1" />}
        </div>
      </div>
    </div>
  )
}
