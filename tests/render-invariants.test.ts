import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { herdrSessionTitle, sessionDisplayName } from '../core/domain/session-tree'
import {
  cellWidth,
  clip,
  clipLabel,
  clipMiddle,
  cutToCells,
  drawableText,
  graphemesOf,
  sliceHead,
  sliceTail,
} from '../core/domain/text'

const ADVERSARIAL_STRINGS = [
  '',
  'plain ASCII text for width checks',
  '\x1b[31mred\x1b[0m \x1b[1;4;38;5;196mstyled\x1b[0m',
  '\x1b]52;c;ZXZpbA==\x07after-osc52',
  '\x1b]8;;https://example.com\x07link\x1b]8;;\x07',
  '\x1b]8;;https://example.com\x1b\\st-link\x1b]8;;\x1b\\',
  'before\x00\x01\x02\x07\x08\x0b\x0c\x1f\x7f\x9b31mafter',
  '你好世界测试宽字符对齐',
  'e\u0301a\u0300n\u0303 combining marks',
  '🇺🇸🇯🇵🇬🇧 flag emoji sequences',
  '👨‍👩‍👧‍👦 family zwj sequence',
  `https://example.com/${'segment/'.repeat(20)}end`,
  '/Users/name/dir  with   spaces/file.ts',
  '550e8400-e29b-41d4-a716-446655440000',
]

const CONTROL_PATTERN = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i++
    } else if (code >= 0xdc00 && code <= 0xdfff) return true
  }
  return false
}

describe('render invariants', () => {
  test('drawableText strips all ANSI escapes, OSC strings, and C0/C1 controls', () => {
    for (const sample of ADVERSARIAL_STRINGS) {
      const clean = drawableText(sample)
      expect(CONTROL_PATTERN.test(clean)).toBe(false)
      expect(clean.includes('\x1b')).toBe(false)
      expect(clean.includes('\x07')).toBe(false)
      expect(clean.includes('ZXZpbA==')).toBe(false)
    }
  })

  test('cutToCells never exceeds width and never produces lone surrogates across widths 0..80', () => {
    for (const sample of ADVERSARIAL_STRINGS) {
      const clean = drawableText(sample)
      for (const width of [0, 1, 2, 3, 5, 10, 19, 20, 40, 60, 80]) {
        const cut = cutToCells(clean, width)
        expect(cellWidth(cut)).toBeLessThanOrEqual(width)
        expect(hasLoneSurrogate(cut)).toBe(false)
      }
      expect(graphemesOf(clean).join('')).toBe(clean)
      for (const max of [5, 12, 30]) {
        expect(hasLoneSurrogate(clip(clean, max))).toBe(false)
        expect(hasLoneSurrogate(clipLabel(clean, max))).toBe(false)
        expect(hasLoneSurrogate(clipMiddle(clean, max, Math.floor(max / 2)))).toBe(false)
      }
    }
  })

  test('clip, clipLabel, and clipMiddle never split surrogate pairs at exact emoji boundaries', () => {
    const clipped = clip('ab😀cd', 3)
    expect(clipped).toBe('ab …[cut]')
    expect(hasLoneSurrogate(clipped)).toBe(false)

    const labeled = clipLabel('ab😀cd', 4)
    expect(labeled).toBe('ab…')
    expect(hasLoneSurrogate(labeled)).toBe(false)

    const both = clipMiddle('ab😀efghij😀kl', 6, 3)
    expect(both).toBe('ab\n…[cut]\nkl')
    expect(hasLoneSurrogate(both)).toBe(false)

    const headCut = clipMiddle('ab😀cdefgh', 6, 3)
    expect(headCut).toBe('ab\n…[cut]\nfgh')
    expect(hasLoneSurrogate(headCut)).toBe(false)

    const tailCut = clipMiddle('abcdefgh😀xy', 6, 3)
    expect(tailCut).toBe('abc\n…[cut]\nxy')
    expect(hasLoneSurrogate(tailCut)).toBe(false)
  })

  test('a cut keeps a joined emoji, a flag and an accented letter whole or leaves it out', () => {
    for (const character of ['👨‍👩‍👧‍👦', '👩🏽‍💻', '🇺🇸', 'e\u{301}']) {
      const text = `ab${character}cd`
      for (let max = 0; max <= text.length; max++) {
        const isWithin = max >= 2 && max < 2 + character.length
        expect(sliceHead(text, max)).toBe(isWithin ? 'ab' : text.slice(0, max))
        expect(sliceTail(text, max)).toBe(isWithin ? 'cd' : text.slice(text.length - max))
      }
    }
  })

  test('sessionDisplayName and herdrSessionTitle strip terminal controls before filtering candidates', () => {
    const cases: [string | null | undefined, string | null | undefined][] = [
      [null, null],
      ['', ''],
      ['   ', 'fallback'],
      ['\x1b[31m\x00\x07', 'My Project'],
      ['550e8400-e29b-41d4-a716-446655440000', 'Backend API'],
      ['⠧ Working', ''],
    ]
    for (const [raw, fallback] of cases) {
      const name = sessionDisplayName(raw, fallback)
      expect(name.trim().length).toBeGreaterThan(0)
      expect(CONTROL_PATTERN.test(name)).toBe(false)
    }

    expect(herdrSessionTitle({ tabName: 'Codex', title: 'Fix timeout', fallback: 'Fallback' })).toBe('Fix timeout')
    expect(herdrSessionTitle({ tabName: '\x1b[32mCodex\x1b[0m', title: 'Fix timeout', fallback: 'Fallback' })).toBe(
      'Fix timeout',
    )
    expect(herdrSessionTitle({ tabName: '\x1b[32m123\x1b[0m', title: 'Fix timeout', fallback: 'Fallback' })).toBe(
      'Fix timeout',
    )
    expect(herdrSessionTitle({ tabName: 'Worker (Codex)', programName: 'Worker (Codex)', title: 'Fix timeout' })).toBe(
      'Fix timeout',
    )
    expect(herdrSessionTitle({ tabName: 'Worker  App', programName: 'Worker App', title: 'Fix timeout' })).toBe(
      'Fix timeout',
    )
    expect(
      herdrSessionTitle({
        tabName: '\x1b[32mWorker  (Codex)\x1b[0m',
        programName: 'Worker (Codex)',
        title: 'Fix timeout',
      }),
    ).toBe('Fix timeout')
    expect(herdrSessionTitle({ title: '\x1b[31m\x00', name: 'Usable name', fallback: 'Fallback' })).toBe('Usable name')
  })
})
