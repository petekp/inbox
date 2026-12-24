import './gpui-stand-in'
import type { PageRow } from '../src/paint-steps'

const { spacedRows } = await import('../src/paint-space')

export function rowEls(...args: Parameters<typeof spacedRows>): ReturnType<PageRow['draw']>[] {
  const work = spacedRows(...args)
  let part = work.next()
  while (!part.done) part = work.next()

  return part.value.rows.map(row => row.draw())
}
