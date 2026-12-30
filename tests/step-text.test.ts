import { expect, test } from 'claude-code/testing'
import { textBesidePrs } from '../core/view/step-text'

const cases: [text: string, lines: Record<string, string>, shown: string | null][] = [
  ['Draft #52 is open, saved recipes keep their size', { '#52': 'Draft' }, 'Saved recipes keep their size'],
  ['PR #52 waits for review', { '#52': 'Waiting on a reviewer · 2d' }, null],
  ['PR #52 waits for review', { '#52': 'Ready to merge' }, 'Waits for review'],
  [
    '#51 has 2 failing checks and the import is being rewritten',
    { '#51': '2 checks failed' },
    'The import is being rewritten',
  ],
  ['The build failed', { '#51': 'Ready to merge' }, 'The build failed'],
  ['Remains draft until the price is set', { '#52': 'Draft' }, 'Remains draft until the price is set'],
  ['Rework the menus and drafts', { '#52': 'Draft' }, 'Rework the menus and drafts'],
  ['PR #52 waits on review and copy', { '#52': 'Waiting on a reviewer' }, 'Waits on review and copy'],
  ['PR #52 is not a draft', { '#52': 'Draft' }, 'The PR is not a draft'],
  ['PR #52, the undo key, is a draft', { '#52': 'Draft' }, 'The PR, the undo key, is a draft'],
  ['Depends on PR #52', { '#52': 'Draft' }, 'Depends on the PR'],
  ['Fixing PR #51', { '#51': '2 checks failed' }, 'Fixing the PR'],
  ['Waits for #60 to merge', { '#52': 'Draft' }, 'Waits for #60 to merge'],
  ['Trying option #2', { '#52': 'Draft' }, 'Trying option #2'],
  ['#47 and #48 are up', { '#47': 'Waiting on a reviewer', '#48': 'Draft' }, null],
  ['PR #47 adds undo, #48 adds redo', { '#47': 'Draft', '#48': 'Draft' }, 'PR #47 adds undo, #48 adds redo'],
  ['PR #52 is a draft and Dana tests it', { '#52': 'Draft' }, 'The PR is a draft and Dana tests it'],
  ['PR #52 is a draft. Dana tests it', { '#52': 'Draft' }, 'Dana tests it'],
  ['Rebase on the schema change (#11)', { '#52': 'Draft' }, 'Rebase on the schema change (#11)'],
  ['Land both halves (#52, #53)', { '#52': 'Draft' }, 'Land both halves (#52, #53)'],
  ['Undo keeps the row (PR #52)', { '#52': 'Draft' }, 'Undo keeps the row'],
  ['Undo works, PR #52 waits on copy', { '#52': 'Draft' }, 'Undo works, the PR waits on copy'],
  ['Needs review on PR #52 and a rebase', { '#52': 'Waiting on a reviewer' }, 'Needs review on the PR and a rebase'],
  [
    'Needs review on #52, a rebase and copy',
    { '#52': 'Waiting on a reviewer' },
    'Needs review on the PR, a rebase and copy',
  ],
  [
    'Waits on review of #52 and Dana’s answer',
    { '#52': 'Waiting on a reviewer' },
    'Waits on review of the PR and Dana’s answer',
  ],
  ['PR #52 is approved and checks pass', { '#52': 'Ready to merge' }, null],
  ['Merge backend PR #52 first', { '#52': 'Ready to merge' }, 'Merge backend PR #52 first'],
  ['Merge the open PR #52', { '#52': 'Ready to merge' }, 'Merge the open PR #52'],
  ['Open and close the menu by key', { '#52': 'Draft' }, 'Open and close the menu by key'],
  ['Waits on acme/app#52', { '#52': 'Draft' }, 'Waits on acme/app#52'],
  ['Draft #52 is open', {}, 'Draft #52 is open'],
]

for (const [text, lines, shown] of cases) {
  const prs = Object.entries(lines).map(([number, line]) => ({ number, state: { text: line, tone: 'muted' as const } }))
  const beside = prs.map(pr => `${pr.number} "${pr.state.text}"`).join(' and ') || 'no PR'
  test(`a step with ${beside} shows "${text}" as ${shown === null ? 'nothing' : `"${shown}"`}`, () => {
    expect(textBesidePrs(text, prs)).toBe(shown)
  })
}
