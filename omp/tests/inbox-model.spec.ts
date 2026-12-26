import { describe, expect, test } from 'bun:test'

import { inboxEffort, inboxModel } from '../src/inbox-model'

type FakeModel = { id: string; provider: string; identity: { family?: string | null; revision?: string | null } }

function makeModels(list: readonly FakeModel[], roles: Record<string, FakeModel | undefined> = {}) {
  return {
    list: () => list,
    resolve: (role: string) => roles[role],
  }
}

describe('inboxModel resolution', () => {
  test('prefers the @inbox role when set and resolvable', () => {
    const custom: FakeModel = { id: 'custom-inbox', provider: 'openai', identity: { family: 'gpt', revision: '6.1.0' } }
    const sonnet: FakeModel = {
      id: 'sonnet-5-6',
      provider: 'anthropic',
      identity: { family: 'sonnet', revision: '5.6.0' },
    }
    const smol: FakeModel = { id: 'smol-1', provider: 'anthropic', identity: { family: 'haiku', revision: '4.5.0' } }

    const picked = inboxModel(makeModels([sonnet, smol], { '@inbox': custom, '@smol': smol }))
    expect(picked?.id).toBe('custom-inbox')
  })

  test('falls back to the newest anthropic Sonnet when @inbox is unset', () => {
    const oldAnthropic: FakeModel = {
      id: 'sonnet-4-5',
      provider: 'anthropic',
      identity: { family: 'sonnet', revision: '4.5.0' },
    }
    const newAnthropic: FakeModel = {
      id: 'sonnet-5-6',
      provider: 'anthropic',
      identity: { family: 'sonnet', revision: '5.6.0' },
    }
    const multiDigit: FakeModel = {
      id: 'sonnet-5-10',
      provider: 'anthropic',
      identity: { family: 'sonnet', revision: '5.10.0' },
    }
    const otherProvider: FakeModel = {
      id: 'openrouter-sonnet-6',
      provider: 'openrouter',
      identity: { family: 'sonnet', revision: '6.0.0' },
    }

    const picked = inboxModel(makeModels([oldAnthropic, otherProvider, newAnthropic, multiDigit]))
    expect(picked?.id).toBe('sonnet-5-10')
  })

  test('uses the newest non-anthropic Sonnet when anthropic offers no Sonnet', () => {
    const oldOr: FakeModel = {
      id: 'or-sonnet-5-5',
      provider: 'openrouter',
      identity: { family: 'sonnet', revision: '5.5.0' },
    }
    const newBedrock: FakeModel = {
      id: 'bedrock-sonnet-5-6',
      provider: 'bedrock',
      identity: { family: 'sonnet', revision: '5.6.0' },
    }
    const smol: FakeModel = { id: 'smol-1', provider: 'openrouter', identity: { family: 'haiku', revision: '4.5.0' } }

    const picked = inboxModel(makeModels([oldOr, newBedrock, smol], { '@smol': smol }))
    expect(picked?.id).toBe('bedrock-sonnet-5-6')
  })

  test('falls back to @smol when neither @inbox nor any Sonnet is available', () => {
    const opus: FakeModel = { id: 'opus-5-5', provider: 'anthropic', identity: { family: 'opus', revision: '5.5.0' } }
    const smol: FakeModel = { id: 'haiku-4-5', provider: 'anthropic', identity: { family: 'haiku', revision: '4.5.0' } }

    const picked = inboxModel(makeModels([opus, smol], { '@smol': smol }))
    expect(picked?.id).toBe('haiku-4-5')
  })

  test('returns null when @inbox, Sonnet, and @smol are all unavailable', () => {
    const opus: FakeModel = { id: 'opus-5-5', provider: 'anthropic', identity: { family: 'opus', revision: '5.5.0' } }
    expect(inboxModel(makeModels([opus]))).toBeNull()
  })
})

describe('inboxEffort', () => {
  const effortOf = (revision: string, compat?: object) => inboxEffort({ identity: { revision }, compat })

  test('asks for low effort when omp would send Sonnet 5.6 the between_tools setting it refuses', () => {
    expect(effortOf('5.6.0', { supportsBetweenToolsThinking: true })).toBe('low')
  })

  test('asks for no effort from Sonnet 5.5, which takes between_tools', () => {
    expect(effortOf('5.5.0', { supportsBetweenToolsThinking: true })).toBeUndefined()
  })

  test('asks for no effort when omp does not plan to send between_tools', () => {
    expect(effortOf('5.6.0', { supportsBetweenToolsThinking: false })).toBeUndefined()
    expect(effortOf('5.6.0', {})).toBeUndefined()
    expect(effortOf('6.1.0')).toBeUndefined()
  })
})
