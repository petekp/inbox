import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Session } from '../types'
import type { LookTable } from '../core/domain/client-features'
import { CLIENTS, PUBLISHED_LOOKS } from '../core/domain/clients'
import { withDialogRow } from '../core/view/dialog-row'
import type { Look } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { contractSessions } from './view-contract-sessions'
import { LOOK_GAPS, repeatedTexts, rowTexts, statusFoldIds, statusTexts, textFields } from './view-contract'
import { openStepsFoldIds, stepsTextFields, stepsTexts } from './view-contract-steps'

const NOW = 1_000_000_000
const DAY = 86_400_000
const DIALOG = { kind: 'permission', text: 'Claude to push main to origin', command: 'git push origin main' } as const
const LOOKS = Object.keys(LOOK_GAPS) as Look[]

const TABLE_OF: Record<Look, LookTable['support']> = {
  terminal: CLIENTS['claude-code'].support,
  desktop: CLIENTS['claude-code'].support,
  codex: CLIENTS.codex.support,
  omp: CLIENTS.omp.support,
  herdr: PUBLISHED_LOOKS.herdr.support,
}

const viewOf = (session: Session) =>
  withDialogRow(sessionView(session, NOW, SETTLED_MS, { ...NO_HOLDS, shownSince: NOW - DAY }), DIALOG, 'Claude')

test('the contract sessions give every field a look shows as words at least once', () => {
  const given = new Set(
    contractSessions(NOW, 'Claude').flatMap(({ session }) => {
      const v = viewOf(session)
      const rows = [...v.needsYou.questions, ...v.needsYou.tasks, ...v.findings.rows]
      const open = statusFoldIds(v.statusPage)

      return LOOKS.flatMap(look => [
        ...rows.flatMap(r => rowTexts(r, { look, now: NOW })),
        ...statusTexts(v.statusPage, { look, now: NOW }, id => open.includes(id)),
        ...stepsTexts(v.steps, { look, now: NOW }, id => openStepsFoldIds(v.steps).includes(id)),
      ]).map(e => e.field)
    }),
  )

  expect([...textFields(), ...stepsTextFields()].filter(f => !given.has(f))).toEqual([])
})

test('each field a look leaves out names a feature its parity table does not mark full', () => {
  const marked = LOOKS.flatMap(look =>
    Object.entries(LOOK_GAPS[look]).map(([field, feature]) => `${look} ${field} ${TABLE_OF[look][feature!].kind}`),
  )

  expect(marked.filter(m => m.endsWith(' full') || m.endsWith(' host'))).toEqual([])
})

test('no text a row or the Status page must draw shows anywhere else on its screen', () => {
  const repeats = contractSessions(NOW, 'Claude').flatMap(({ name, session }) => {
    const v = viewOf(session)
    const tabs = [[...v.needsYou.questions, ...v.needsYou.tasks], v.findings.rows]
    const open = statusFoldIds(v.statusPage)

    return LOOKS.flatMap(look => {
      const rows = tabs.flatMap(tab =>
        tab.flatMap(row => {
          const others = [
            ...tab.filter(r => r !== row).flatMap(r => rowTexts(r, { look, now: NOW }).map(e => e.text)),
            ...row.actions.map(a => a.label),
          ]

          return repeatedTexts(rowTexts(row, { look, now: NOW }), others).map(
            e => `${name} ${look} ${row.id} ${e.field} "${e.text}"`,
          )
        }),
      )
      const page = statusTexts(v.statusPage, { look, now: NOW }, id => open.includes(id))
      const status = page.flatMap((e, n) =>
        repeatedTexts(
          [e],
          page.filter((_, m) => m !== n).map(o => o.text),
        ).map(r => `${name} ${look} Status ${r.field} "${r.text}"`),
      )

      return [...rows, ...status]
    })
  })

  expect([...new Set(repeats)]).toEqual([])
})
