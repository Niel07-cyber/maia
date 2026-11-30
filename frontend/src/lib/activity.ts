// The status line shown while MAIA works: what it is doing right now, in plain words.

import type { ToolStart } from '@/api'

/** What MAIA is doing right now, in plain words, from the tool it is running. */
export function activityLabel(call: ToolStart | null): string {
  if (!call) return 'Thinking'
  const args = call.arguments
  const id = (key: string) => (typeof args[key] === 'string' ? ` ${args[key]}` : '')
  switch (call.name) {
    case 'search_manual':
      return typeof args.query === 'string' && args.query
        ? `Searching the manual for "${args.query}"`
        : 'Searching the manual'
    case 'get_asset':
      return `Looking up${id('asset_id') || ' the asset'}`
    case 'check_stock':
      return `Checking stock${id('part_number') ? ` of${id('part_number')}` : ''}`
    case 'log_step':
      return typeof args.step === 'number' ? `Logging step ${args.step}` : 'Logging the step'
    case 'create_work_order':
      return 'Opening the work order'
    case 'reserve_parts':
      return 'Reserving parts'
    case 'generate_shift_report':
      return 'Writing the shift report'
    default:
      return `Running ${call.name}`
  }
}
