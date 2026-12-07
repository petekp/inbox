import { expect, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { HerdrProvider } from '../src/herdr-provider'

test('HerdrProvider honors fleet.parent and regroups domain delegates under a live restarted coordinator', () => {
  const now = 10_000
  const placeOn = () => ({
    machine: null,
    io: {
      now: () => now,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    appHome: () => '/app',
    read: async () => ({ is: 'missing' as const }),
  })
  const provider = new HerdrProvider(placeOn)
  provider.syncTerminals(
    [
      {
        address: 't-old-coord',
        labels: {
          [SESSION_LABEL]: 's-old-coord',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
        },
        program: { name: 'zsh', shell: true },
      },
      {
        address: 't-live-coord',
        labels: {
          [SESSION_LABEL]: 's-live-coord',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-second-coord',
        labels: {
          [SESSION_LABEL]: 's-second-coord',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-other-live',
        labels: { [SESSION_LABEL]: 's-other-live', [HOME_LABEL]: '/app' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-explicit',
        parent: 't-other-live',
        labels: { [SESSION_LABEL]: 's-explicit', [HOME_LABEL]: '/app', 'fleet.parent': 't-live-coord' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-regrouped',
        parent: 't-gone',
        labels: {
          [SESSION_LABEL]: 's-regrouped',
          [HOME_LABEL]: '/app',
          'fleet.parent': 't-gone',
          'fleet.domain': 'inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
    ],
    now,
  )

  expect(provider.entryOf('herdr:local:s-explicit')?.explicitParentKey).toBe('herdr:local:s-live-coord')
  expect(provider.entryOf('herdr:local:s-regrouped')?.explicitParentKey).toBe('herdr:local:s-second-coord')
  expect(provider.entryOf('herdr:local:s-second-coord')?.explicitParentKey).toBeNull()
})
