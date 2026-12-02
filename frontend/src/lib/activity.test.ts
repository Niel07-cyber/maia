import { describe, expect, it } from 'vitest'

import { activityLabel } from './activity'

describe('activityLabel', () => {
  it('says the model is thinking when no tool is running', () => {
    expect(activityLabel(null)).toBe('Thinking')
  })

  it('describes each tool with the arguments the model chose', () => {
    expect(
      activityLabel({ name: 'search_manual', arguments: { query: 'carbon strip limits' } }),
    ).toBe('Searching the manual for "carbon strip limits"')
    expect(activityLabel({ name: 'get_asset', arguments: { asset_id: 'RV200-027-PAN' } })).toBe(
      'Looking up RV200-027-PAN',
    )
    expect(activityLabel({ name: 'log_step', arguments: { step: 3 } })).toBe('Logging step 3')
  })

  it('still reads well when arguments are missing or the tool is unknown', () => {
    expect(activityLabel({ name: 'search_manual', arguments: {} })).toBe('Searching the manual')
    expect(activityLabel({ name: 'get_asset', arguments: {} })).toBe('Looking up the asset')
    expect(activityLabel({ name: 'new_tool', arguments: {} })).toBe('Running new_tool')
  })
})
