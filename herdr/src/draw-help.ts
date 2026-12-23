import { HELP_COPY, helpKeys, MARK_LEGEND } from '../../core/view/help'
import type { Block } from './blocks'

/**
 * The Help page: the keys the look takes, then every mark with what it means. Which inbox build the host runs, when the host says, sits at the right end of the Keys title.
 */
export function helpBlocks(version: string | null): Block[] {
  const keys = helpKeys('herdr')
  const heading = (id: string, text: string, aside?: string): Block => ({
    kind: 'heading',
    id,
    text,
    count: null,
    mark: null,
    buttons: [],
    isLabel: false,
    ...(aside === undefined ? {} : { aside }),
  })
  const keyIdOf = (k: (typeof keys)[number]) => `key ${k.keys}`
  const markIdOf = (m: (typeof MARK_LEGEND)[number]) => `mark ${m.mark}`
  const helpColumn = [...keys.map(keyIdOf), ...MARK_LEGEND.map(markIdOf)]
  const line = (id: string, name: string, does: string): Block => ({
    kind: 'status',
    id,
    depth: 0,
    mark: null,
    name,
    isBold: true,
    nameLevel: 'plain',
    stall: null,
    does,
    under: [],
    buttons: [],
    helpColumn,
  })

  return [
    heading('help keys', HELP_COPY.keys, version ?? undefined),
    ...keys.map(k => line(keyIdOf(k), k.keys, k.does)),
    heading('help indicators', HELP_COPY.indicators),
    ...MARK_LEGEND.map((m): Block => ({
      kind: 'status',
      id: markIdOf(m),
      depth: 0,
      mark: { text: m.mark, tone: m.tone, isRunning: m.isRunning },
      name: '',
      isBold: false,
      nameLevel: 'plain',
      stall: null,
      does: m.words,
      under: [],
      buttons: [],
      helpColumn,
    })),
  ]
}
