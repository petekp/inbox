import { expect, test } from 'claude-code/testing'
import { textBesidePrs } from '../core/view/step-text'

const cases: [text: string, numbers: string[], shown: string | null][] = [
  ['Draft #52 is open, saved recipes keep their size', ['#52'], 'Saved recipes keep their size'],
  ['PR #52 waits for review', ['#52'], null],
  ['#51 has 2 failing checks and the import is being rewritten', ['#51'], 'The import is being rewritten'],
  ['Remains draft until the price is set', ['#52'], 'Until the price is set'],
  ['Rework the menus and drafts', ['#52'], 'Rework the menus and drafts'],
  ['Fixing PR #51', ['#51'], 'Fixing the PR'],
  ['Waits for #60 to merge', ['#52'], 'Waits for #60 to merge'],
  ['Trying option #2', ['#52'], 'Trying option #2'],
  ['Draft #52 is open', [], 'Draft #52 is open'],
]

for (const [text, numbers, shown] of cases)
  test(`a step with ${numbers.join(' and ') || 'no PR'} shows "${text}" as ${shown === null ? 'nothing' : `"${shown}"`}`, () => {
    expect(textBesidePrs(text, numbers)).toBe(shown)
  })
