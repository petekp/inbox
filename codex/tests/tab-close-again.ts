import assert from 'node:assert/strict'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { inTab } from './tab-harness'

type Harness = Parameters<Parameters<typeof inTab>[0]>[0]

export async function closeAgainAfter(ms: number, { moves, fades, settle, after }: Harness) {
  await import('../src/tab')
  const { read } = await import('../src/tab-ui')
  await settle()
  await read()
  await settle()
  await after(600)
  const rowOf = (id: string) => {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-motion]')).find(e =>
      e.dataset.motion?.includes(id),
    )
    if (!row) throw new Error(`no row for ${id}`)
    return row
  }
  const press = async (id: string) => {
    const line = rowOf(id).querySelector<HTMLElement>('button.line')
    if (!line) throw new Error(`row ${id} has no line button`)
    line.click()
    await settle()
  }
  await press('i1')
  await after(LEAVE_FADE_MS + 40)
  await press('i1')
  await after(ms)
  fades.length = 0
  moves.length = 0
  await press('i1')
  const panelFades = fades.filter(f => f.el.closest('.panel') && rowOf('i1').contains(f.el))
  const shrinks = moves.filter(m => m.key.includes('i1'))
  assert.ok(shrinks.length > 0, 'closing i1 started no glide')

  return { panelFades, fadesOut: panelFades.filter(f => f.to === 0), shrinks }
}

export const shape = (fades: { from: number; to: number; delay: number; duration: number }[]) =>
  JSON.stringify(fades.map(({ from, to, delay, duration }) => ({ from, to, delay, duration })))
