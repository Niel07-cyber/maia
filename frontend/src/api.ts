// Typed client for the MAIA backend API.

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

export type ToolEvent = {
  name: string
  ok: boolean
  confirmed: boolean | null
  // What the tool returned (JSON). Its shape depends on the tool; see the types below.
  result?: unknown
}

export type Band = 'within_limits' | 'below_warning' | 'below_minimum' | 'at_or_below_critical'

export type Priority = 'low' | 'medium' | 'high'

export type Assessment = {
  reading: number
  unit: string
  band: Band
  limits: string
  withdraw_from_service: boolean
  work_order_priority: Priority | null
}

export type AssetInfo = {
  asset_id: string
  vehicle_id: string
  vehicle_status: 'in_service' | 'out_of_service'
  name: string
  open_work_orders: number
}

export type StepLogged = {
  step_log_id: number
  procedure_code: string
  step: number
  reading: number | null
  unit: string | null
  assessment: Assessment | null
}

export type WorkOrderInfo = {
  work_order_id: number
  asset_id: string | null
  vehicle_id: string
  procedure_code: string
  priority: Priority
  description: string
}

export type ReservationInfo = {
  work_order_id: number
  part_number: string
  quantity: number
}

export type PendingAction = {
  tool: string
  description: string
}

export type ChatReply = {
  text: string
  events: ToolEvent[]
  pending: PendingAction[]
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return parse<T>(response)
}

async function parse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const detail = await response
      .json()
      .then((data: { detail?: unknown }) => data.detail)
      .catch(() => undefined)
    throw new ApiError(
      response.status,
      typeof detail === 'string' ? detail : `Request failed (${response.status})`,
    )
  }
  return (await response.json()) as T
}

export async function createSession(): Promise<string> {
  const data = await post<{ session_id: string }>('/api/sessions')
  return data.session_id
}

/** A tool the agent has started, with the arguments it chose (for example the search query). */
export type ToolStart = {
  name: string
  arguments: Record<string, unknown>
}

/** Called while a turn runs, so the chat can show progress before the reply is complete. */
export type TurnHandlers = {
  onToolStart?: (call: ToolStart) => void // a tool is about to run
  onTool?: (event: ToolEvent) => void // a tool has finished
  onText?: (delta: string) => void // the next piece of the reply text
}

export function sendMessage(
  sessionId: string,
  text: string,
  handlers: TurnHandlers = {},
): Promise<ChatReply> {
  return streamTurn(`/api/sessions/${sessionId}/messages/stream`, { text }, handlers)
}

export function confirmPending(
  sessionId: string,
  approved: boolean,
  handlers: TurnHandlers = {},
): Promise<ChatReply> {
  return streamTurn(`/api/sessions/${sessionId}/confirmation/stream`, { approved }, handlers)
}

/**
 * Run one turn and read its Server-Sent Events: "tool" and "text" while the agent works,
 * then "reply" (the full reply, which is returned) or "error" (which is thrown).
 */
async function streamTurn(path: string, body: unknown, handlers: TurnHandlers): Promise<ChatReply> {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  })
  if (!response.ok || !response.body) return parse<ChatReply>(response) // throws ApiError

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += value
    let end: number
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const reply = handleEvent(buffer.slice(0, end), handlers)
      buffer = buffer.slice(end + 2)
      if (reply) return reply
    }
  }
  throw new ApiError(502, 'The connection to the MAIA server was interrupted.')
}

function handleEvent(block: string, handlers: TurnHandlers): ChatReply | undefined {
  let kind = 'message'
  let data = ''
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) kind = line.slice(7)
    else if (line.startsWith('data: ')) data += line.slice(6)
  }
  const payload: unknown = JSON.parse(data)
  switch (kind) {
    case 'tool_start':
      handlers.onToolStart?.(payload as ToolStart)
      return undefined
    case 'tool':
      handlers.onTool?.(payload as ToolEvent)
      return undefined
    case 'text':
      handlers.onText?.((payload as { delta: string }).delta)
      return undefined
    case 'reply':
      return payload as ChatReply
    case 'error': {
      const { status, detail } = payload as { status: number; detail: string }
      throw new ApiError(status, detail)
    }
    default:
      return undefined
  }
}

export async function resetDemo(): Promise<void> {
  await post<{ status: string }>('/api/demo/reset')
}

/** Turn a push-to-talk recording into text. */
export async function transcribe(audio: Blob): Promise<string> {
  const form = new FormData()
  const extension = audio.type.includes('mp4') ? 'mp4' : audio.type.includes('ogg') ? 'ogg' : 'webm'
  form.append('audio', audio, `speech.${extension}`)
  // No Content-Type header: the browser sets the multipart boundary itself.
  const response = await fetch(`${API_URL}/api/transcribe`, { method: 'POST', body: form })
  const data = await parse<{ text: string }>(response)
  return data.text
}
