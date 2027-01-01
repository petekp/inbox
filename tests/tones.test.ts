import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  DARK_DALTONIZED_TONES,
  DARK_TONES,
  fadedOver,
  FAINT_TEXT,
  FAINT_TEXT_CONTRAST,
  faintOver,
  FILLED_STATE_SHARE,
  fillWithin,
  LIGHT_DALTONIZED_TONES,
  LIGHT_TONES,
  MUTED_TEXT,
  SELECTED_FILL_CONTRAST,
  SELECTED_FILL_SHARE,
  STATE_FILL_CONTRAST,
  STATE_FILL_SHARE,
  THEME_BACKGROUND,
  THEME_TEXT,
  WAITING_TEXT_CONTRAST,
  waitingOver,
} from '../core/view/tones'
import { paletteFor } from '../hooks/pane/palettes'
import { UNDO_FILL } from '../hooks/pane/pane-undo'

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [0, 1, 2].map(i => {
    const c = Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: string, b: string) => {
  const [lighter = 0, darker = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (lighter + 0.05) / (darker + 0.05)
}

const MARKER_TONES = new Set(['issue', 'errorMark'])

const CLAUDE_APP_PAGE = { light: '#ffffff', dark: '#191919' }
const CODEX_APP = { light: { page: '#ffffff', text: '#1a1c1f' }, dark: { page: '#181818', text: '#ffffff' } }
const WEB_TEXT = { light: '#1f1f1f', dark: THEME_TEXT.dark }
const TERMINAL_THEMES = [
  { theme: 'dark', inlinePage: THEME_BACKGROUND.dark, dockedPage: '#262626' },
  { theme: 'dark-daltonized', inlinePage: THEME_BACKGROUND.dark, dockedPage: '#262626' },
  { theme: 'light', inlinePage: THEME_BACKGROUND.light, dockedPage: '#f5f5f5' },
  { theme: 'light-daltonized', inlinePage: THEME_BACKGROUND.light, dockedPage: '#f3f3f3' },
]

const overPage = (fill: string | undefined, page: string) => {
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(fill ?? '')
  if (!rgba) throw new Error(`The fill is not an rgba() color: ${fill}`)
  const hex = rgba.slice(1, 4).map(c => Number(c).toString(16).padStart(2, '0'))
  return fadedOver(`#${hex.join('')}`, page, Number(rgba[4]))
}

const grayIn256Colors = (gray: string) => {
  const level = parseInt(gray.slice(1, 3), 16)
  if (gray !== `#${gray.slice(1, 3).repeat(3)}`) throw new Error(`${gray} is not a neutral gray`)
  const step = Math.round(((level - 8) / 247) * 24)
  return `#${(8 + 10 * step).toString(16).padStart(2, '0').repeat(3)}`
}

const terminalFill = (theme: string) => {
  const { selection } = paletteFor(theme, 'terminal')
  if (!selection) throw new Error(`The ${theme} theme has no selected row fill`)
  return selection
}

test('every tone reads over its theme’s background at 4.5:1, a marker-only tone at 3:1, and muted text at 4.5:1', () => {
  const themes = [
    [DARK_TONES, THEME_BACKGROUND.dark],
    [LIGHT_TONES, THEME_BACKGROUND.light],
    [DARK_DALTONIZED_TONES, THEME_BACKGROUND.dark],
    [LIGHT_DALTONIZED_TONES, THEME_BACKGROUND.light],
  ] as const
  const unreadable = themes.flatMap(([tones, background]) =>
    Object.entries(tones).filter(([name, hex]) => contrast(hex, background) < (MARKER_TONES.has(name) ? 3 : 4.5)),
  )
  expect(unreadable).toEqual([])
  expect(contrast(MUTED_TEXT.dark, THEME_BACKGROUND.dark) >= 4.5).toBe(true)
  expect(contrast(MUTED_TEXT.light, THEME_BACKGROUND.light) >= 4.5).toBe(true)
})

test('a faded color is the color at full share, the color under it at none, and each channel’s mix between', () => {
  expect(fadedOver('#ff8000', '#000000', 1)).toBe('#ff8000')
  expect(fadedOver('#ff8000', '#000000', 0)).toBe('#000000')
  expect(fadedOver('#ff8000', '#204060', 0.5)).toBe('#906030')
})

test('faint text reads at the faint contrast, under muted text, and is muted where muted already reads at it or less', () => {
  for (const mode of ['dark', 'light'] as const) {
    const ratio = contrast(FAINT_TEXT[mode], THEME_BACKGROUND[mode])
    expect(ratio >= FAINT_TEXT_CONTRAST && ratio < FAINT_TEXT_CONTRAST + 0.1).toBe(true)
    expect(ratio < contrast(MUTED_TEXT[mode], THEME_BACKGROUND[mode])).toBe(true)
  }
  expect(faintOver('#999999', '#ffffff')).toBe('#999999')
})

test('a waiting button’s label is muted where muted reads at 4.5:1, and otherwise moves toward the text just far enough to', () => {
  expect(waitingOver('#595959', '#1f1f1f', '#ffffff')).toBe('#595959')
  for (const [muted, text, under] of [
    ['#8c8d8f', '#1a1c1f', '#ffffff'],
    ['#6b6b6b', '#ffffff', '#181818'],
  ] as const) {
    const ratio = contrast(waitingOver(muted, text, under), under)
    expect(contrast(muted, under) < WAITING_TEXT_CONTRAST).toBe(true)
    expect(ratio >= WAITING_TEXT_CONTRAST && ratio < WAITING_TEXT_CONTRAST + 0.1).toBe(true)
  }
})

test('a selected row’s fill stands off the page by about as much in every look', () => {
  const fills = [
    ...TERMINAL_THEMES.flatMap(({ theme, inlinePage, dockedPage }) => {
      const fill = terminalFill(theme)
      return [
        [`terminal ${theme}, inline`, fill, inlinePage],
        [`terminal ${theme}, docked`, fill, dockedPage],
        [`terminal ${theme}, inline in 256 colors`, grayIn256Colors(fill), inlinePage],
        [`terminal ${theme}, docked in 256 colors`, grayIn256Colors(fill), grayIn256Colors(dockedPage)],
      ]
    }),
    ...(['light', 'dark'] as const).flatMap(mode => {
      const claudeApp = overPage(paletteFor(mode, 'desktop').selection, CLAUDE_APP_PAGE[mode])
      const codex = CODEX_APP[mode]
      const web = THEME_BACKGROUND[mode]
      return [
        [`Claude app ${mode}`, claudeApp, CLAUDE_APP_PAGE[mode]],
        [`Codex ${mode}`, fadedOver(codex.text, codex.page, SELECTED_FILL_SHARE[mode]), codex.page],
        [`web and iOS ${mode}`, fadedOver(WEB_TEXT[mode], web, SELECTED_FILL_SHARE[mode]), web],
      ]
    }),
  ] as [string, string, string][]
  const outside = fills
    .map(([look, fill, page]) => ({ look, ratio: contrast(fill, page) }))
    .filter(({ ratio }) => ratio < SELECTED_FILL_CONTRAST.min || ratio > SELECTED_FILL_CONTRAST.max)
  expect(outside).toEqual([])
})

const LEAST_SEEN_STEP = 1.03

test('a hovered or held control stands off what it is drawn on by no more than a selected row may, and a press moves it one small step, in every look', () => {
  const mixedLooks = [
    {
      look: 'Codex',
      page: { light: CODEX_APP.light.page, dark: CODEX_APP.dark.page },
      text: { light: CODEX_APP.light.text, dark: CODEX_APP.dark.text },
    },
    { look: 'Antigravity', page: { light: '#ffffff', dark: '#070708' }, text: { light: '#0a0a0c', dark: '#ffffff' } },
    { look: 'web and iOS', page: THEME_BACKGROUND, text: WEB_TEXT },
  ]
  const controls = (['light', 'dark'] as const).flatMap(mode => {
    const app = CLAUDE_APP_PAGE[mode]
    const { raised, pressed, pressedOnSelection, selection } = paletteFor(mode, 'desktop')
    const openTitle = overPage(selection, app)
    return [
      { name: `Claude app ${mode} row`, rest: app, hover: overPage(raised, app), held: overPage(pressed, app) },
      {
        name: `Claude app ${mode} Undo`,
        rest: app,
        hover: overPage(UNDO_FILL.hover, app),
        held: overPage(UNDO_FILL.pressed, app),
      },
      {
        name: `Claude app ${mode} open title`,
        rest: app,
        hover: openTitle,
        held: overPage(pressedOnSelection, openTitle),
      },
      ...mixedLooks.flatMap(({ look, page: pages, text: texts }) => {
        const [page, text] = [pages[mode], texts[mode]]
        const open = fadedOver(text, page, SELECTED_FILL_SHARE[mode])
        const fills = (rest: string) => ({
          rest,
          hover: fadedOver(text, rest, STATE_FILL_SHARE.hover[mode]),
          held: fadedOver(text, rest, STATE_FILL_SHARE.held[mode]),
        })
        return [
          { name: `${look} ${mode} row or button`, ...fills(page) },
          { name: `${look} ${mode} button in an open row`, ...fills(open) },
          {
            name: `${look} ${mode} open row`,
            rest: page,
            hover: open,
            held: fadedOver(text, open, STATE_FILL_SHARE.heldOver[mode]),
          },
          {
            name: `${look} ${mode} filled button`,
            rest: text,
            hover: fadedOver(page, text, FILLED_STATE_SHARE.hover),
            held: fadedOver(page, text, FILLED_STATE_SHARE.held),
          },
        ]
      }),
    ]
  })
  const { hoverMax, heldMax } = STATE_FILL_CONTRAST
  const outside = controls
    .map(({ name, rest, hover, held }) => ({
      name,
      hover: contrast(hover, rest),
      held: contrast(held, rest),
      step: contrast(held, hover),
    }))
    .filter(
      c =>
        c.hover > (c.name.endsWith('open row') ? heldMax : hoverMax) ||
        c.held > heldMax + 0.01 ||
        c.hover < LEAST_SEEN_STEP ||
        c.step < LEAST_SEEN_STEP,
    )
  expect(outside).toEqual([])
})

test('a fill brought within a contrast is the strongest that fits, and none where its color is the page’s', () => {
  const fill = fillWithin('#ffffff', '#21252b', 1.3)
  const at = (alpha: number) => contrast(fadedOver('#ffffff', '#21252b', alpha / 255), '#21252b')
  const alpha = Number.parseInt(fill.slice(7), 16)
  expect(at(alpha) <= 1.3 && at(alpha + 1) > 1.3).toBe(true)
  expect(fillWithin('#ffffff', '#ffffff', 1.3)).toBe('#ffffffff')
})

test('text on the terminal’s selected row reads at 4.5:1, and marks and faint text at 3:1', () => {
  const unreadable = TERMINAL_THEMES.flatMap(({ theme }) => {
    const fill = terminalFill(theme)
    const { tone, mark, muted, supporting, age, key, text, selectionFaint } = paletteFor(theme, 'terminal')
    const atLeast = (min: number, colors: Record<string, string | undefined>) =>
      Object.entries(colors)
        .filter(([, color]) => color?.startsWith('#') && contrast(color, fill) < min)
        .map(([name]) => `${theme} ${name}`)
    const { issue: _issue, errorMark: _errorMark, ...textTones } = tone as Record<string, string>
    return [
      ...atLeast(4.5, { ...textTones, muted, supporting, age, key, text }),
      ...atLeast(3, { ...mark, selectionFaint }),
    ]
  })
  expect(unreadable).toEqual([])
})
