import './gpui-stand-in'
import type { PageRow } from '../src/paint-steps'
import { whole } from './whole-work'

const { spacedRows } = await import('../src/paint-space')

export const rowEls = (...args: Parameters<typeof spacedRows>): ReturnType<PageRow['draw']>[] =>
  whole(spacedRows(...args)).rows.map(row => row.draw())
