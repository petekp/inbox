import { expect, test } from 'bun:test'
import { acknowledgedReceipt } from '../bridge/receipt-outcome'
import type { PreparedReceipt } from '../bridge/receipt-store'

const sent = (press: PreparedReceipt['press'] & { id: string }, text: string): PreparedReceipt => ({
  ...{ id: 'a'.repeat(64), key: 'k', text, ok: true, state: 'submitted', error: '', session: 's-1' },
  ...{ press, sent: { pressId: 'p-1', rowId: press.id } },
})

test('a press its host refused for a row that changed ends refused with the host’s reason, a reply as well as a Dismiss', () => {
  const why = 'This changed before your press.'
  const reply = sent({ action: 'type', id: 'i1', text: 'Go ahead' }, 'Go ahead')
  const dismiss = sent({ action: 'dismiss', id: 'i1' }, '')

  for (const receipt of [reply, dismiss])
    expect(acknowledgedReceipt(receipt, { id: 'p-1', outcome: 'refused', why }, undefined)).toMatchObject({
      ok: false,
      state: 'refused',
      error: why,
    })
})
