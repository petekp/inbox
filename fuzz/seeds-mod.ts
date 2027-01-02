import type { ModCase } from './mod-case'
import { BEL, ESC } from './seeds'

/** Fixed cases for the mod's terminal and desktop looks, run before each mod pass. */
export const MOD_SEEDS: { name: string; issue: number; isOpen: boolean; rule: string; case: ModCase }[] = [
  {
    name: 'a finding whose title holds escapes, in the terminal',
    rule: 'drawn',
    issue: 830,
    isOpen: false,
    case: {
      look: 'terminal',
      columns: 80,
      records: [
        {
          kind: 'finding',
          finding_kind: 'issue',
          title: `Red ${ESC}[31mtext${ESC}[0m and ${ESC}]52;c;aGk=${BEL}clipboard`,
          detail: 'd',
        },
      ],
    },
  },
  {
    name: 'a wrapped title without spaces, with its age between its lines, in the terminal',
    rule: 'title',
    issue: 2420,
    isOpen: false,
    case: {
      look: 'terminal',
      columns: 30,
      records: [{ kind: 'task', ask: '同步失败时是否重试', steps: ['https://example.com/a', '/repo/README.md'] }],
    },
  },
  {
    name: 'a closed finding, whose title is no button, in the terminal',
    rule: 'title',
    issue: 2420,
    isOpen: false,
    case: {
      look: 'terminal',
      columns: 120,
      records: [
        { kind: 'finding', finding_kind: 'issue', title: 'Ship it', detail: 'No' },
        { kind: 'task', ask: 'Ship it' },
      ],
    },
  },
  {
    name: 'a title that holds a Markdown link, in the terminal',
    rule: 'title',
    issue: 2420,
    isOpen: false,
    case: {
      look: 'terminal',
      columns: 30,
      records: [{ kind: 'finding', finding_kind: 'issue', title: '[link](https://example.com) Yes', detail: 'd' }],
    },
  },
]
