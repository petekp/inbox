/**
 * `success` is the green of a met goal and a PR that is ready to merge. It is the same green as `opportunity`, since both
 * mean something good, and neither shares a mark with the other.
 */
export type ToneName =
  'needsYou' | 'issue' | 'findings' | 'tasks' | 'prs' | 'done' | 'success' | 'opportunity' | 'working' | 'error'

type ToneSet = Record<ToneName, string> & {
  /**
   * A marker in the error color. A marker needs only 3:1, so in dark it takes a stronger red than text could. `issue`
   * is a marker only, so it takes this red.
   */
  errorMark: string
  key: string
}

const DARK_ORANGE = '#ffae42'
export const DARK_TONES: ToneSet = {
  needsYou: DARK_ORANGE,
  issue: '#ff6b80',
  findings: '#cab0ff',
  tasks: '#b48cff',
  prs: '#8cc8c0',
  done: '#82c1ff',
  success: '#7ecd8f',
  opportunity: '#7ecd8f',
  working: '#ffffff',
  error: '#ffa3b0',
  errorMark: '#ff6b80',
  key: '#b1b9f9',
}

const LIGHT_ORANGE = '#844100'
export const LIGHT_TONES: ToneSet = {
  needsYou: LIGHT_ORANGE,
  issue: '#a5293d',
  findings: '#7b00e8',
  tasks: '#6a14d9',
  prs: '#006363',
  done: '#0a54a0',
  success: '#25652f',
  opportunity: '#25652f',
  working: '#1a1a1a',
  error: '#a5293d',
  errorMark: '#a5293d',
  key: '#243bf5',
}

const DARK_DALTONIZED_ORANGE = '#ffb04a'
export const DARK_DALTONIZED_TONES: ToneSet = {
  needsYou: DARK_DALTONIZED_ORANGE,
  issue: '#ff6666',
  findings: '#cab0ff',
  tasks: '#b48cff',
  prs: '#a3c2c2',
  done: '#82c1ff',
  success: '#5cf0aa',
  opportunity: '#5cf0aa',
  working: '#ffffff',
  error: '#ffa3a3',
  errorMark: '#ff6666',
  key: '#99ccff',
}

const LIGHT_DALTONIZED_ORANGE = '#784000'
export const LIGHT_DALTONIZED_TONES: ToneSet = {
  needsYou: LIGHT_DALTONIZED_ORANGE,
  issue: '#ad0000',
  findings: '#7400db',
  tasks: '#6400c8',
  prs: '#2d5a5a',
  done: '#005885',
  success: '#17602b',
  opportunity: '#17602b',
  working: '#1a1a1a',
  error: '#ad0000',
  errorMark: '#ad0000',
  key: '#003ae8',
}

export function toneColors(tone: ToneName | 'errorMark'): { light: string; dark: string } {
  return { light: LIGHT_TONES[tone], dark: DARK_TONES[tone] }
}

/**
 * What a banner says: an action failed or the inbox cannot work until something changes, part of it is missing or out
 * of date, a fact, or a question the person answers with the banner's buttons.
 */
export type BannerTone = 'error' | 'warning' | 'notice' | 'ask'

/** A banner's border and fill in a terminal. The fill sits inside the border, so the border is a step stronger. */
type BannerTint = { line: string; fill: string }

/** A fact and a question share one blue, mixed from `DARK_TONES.key`. */
const DARK_BLUE_TINT: BannerTint = { line: '#5d5f73', fill: '#3a3b44' }

export const DARK_BANNER_TINTS: Record<BannerTone, BannerTint> = {
  error: { line: '#7a4a52', fill: '#3d2a2e' },
  warning: { line: '#6e5a2c', fill: '#3a3322' },
  notice: DARK_BLUE_TINT,
  ask: DARK_BLUE_TINT,
}

/** Mixed from `LIGHT_TONES.key`. */
const LIGHT_BLUE_TINT: BannerTint = { line: '#bcc3fb', fill: '#eef0fe' }

export const LIGHT_BANNER_TINTS: Record<BannerTone, BannerTint> = {
  error: { line: '#d9a3ab', fill: '#f8e9eb' },
  warning: { line: '#d6c19a', fill: '#f6efe1' },
  notice: LIGHT_BLUE_TINT,
  ask: LIGHT_BLUE_TINT,
}

/** The backgrounds a terminal theme is drawn for. A terminal does not report its own, so a fade moves toward these. */
export const THEME_BACKGROUND = { dark: '#1e1e1e', light: '#ffffff' }
/** The text color a terminal theme is drawn with, which a title's tint fades toward. A terminal does not report its own. */
export const THEME_TEXT = { dark: '#ececec', light: '#1b1b1b' }
/** Muted text over `THEME_BACKGROUND`, in the terminal's light and dark palettes and in omp's. */
export const MUTED_TEXT = { dark: '#bdbdbd', light: '#595959' }

/** The WCAG contrast ratio of two opaque `#rrggbb` colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r = 0, g = 0, bl = 0] = [0, 1, 2].map(i => {
      const c = Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [lighter = 0, darker = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)

  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * How far a selected row's fill stands off the page in every look, as the WCAG contrast of the fill on the page's
 * background. The minimum is one step between the lightest grays of a terminal with 256 colors.
 */
export const SELECTED_FILL_CONTRAST = { min: 1.09, max: 1.3 }

/** The text color's share in a selected row's fill, in the looks that mix it into the page: the Codex tab and the web and iOS app. */
export const SELECTED_FILL_SHARE = { light: 0.06, dark: 0.08 }

/** The contrast faint text reads at over its background: a step below muted text, at the 3:1 floor. */
export const FAINT_TEXT_CONTRAST = 3

/**
 * `muted` faded toward `under` until it reads at `minContrast`, or `muted` itself where it already reads at that or
 * less.
 */
export function faintAtContrast(muted: string, under: string, minContrast: number): string {
  return contrastRatio(muted, under) <= minContrast ? muted : mixAtContrast(muted, under, under, minContrast)
}

/** `from` moved toward `to` by the least that reads at `minContrast` over `under`. */
function mixAtContrast(to: string, from: string, under: string, minContrast: number): string {
  let [weaker, stronger] = [0, 1]
  for (let step = 0; step < 16; step++) {
    const share = (weaker + stronger) / 2
    if (contrastRatio(fadedOver(to, from, share), under) >= minContrast) stronger = share
    else weaker = share
  }

  return fadedOver(to, from, stronger)
}

/**
 * The faint text level over `under`: `muted` faded toward `under` until it reads at `FAINT_TEXT_CONTRAST`, or `muted`
 * itself where it already reads at that or less.
 */
export function faintOver(muted: string, under: string): string {
  return faintAtContrast(muted, under, FAINT_TEXT_CONTRAST)
}

/** `hex` at `share` of its strength over `under`, as one opaque color, for a fade a terminal draws in steps. */
export function fadedOver(hex: string, under: string, share: number): string {
  const channel = (c: string, i: number) => Number.parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16)
  const mixed = [0, 1, 2].map(i => Math.round(channel(hex, i) * share + channel(under, i) * (1 - share)))

  return `#${mixed.map(c => c.toString(16).padStart(2, '0')).join('')}`
}

/**
 * How far supporting text sits from muted toward the body text. Supporting text is the step brighter than muted that
 * the lines explaining an open row's ask draw in, below its title and buttons.
 */
export const SUPPORTING_TEXT_SHARE = 0.45

/** The supporting text level: `muted` moved `SUPPORTING_TEXT_SHARE` of the way toward `text`. */
export const supportingOver = (muted: string, text: string): string => fadedOver(text, muted, SUPPORTING_TEXT_SHARE)

/** The least contrast a button's label reads at over what is under it while the button's press is out. */
export const WAITING_TEXT_CONTRAST = 4.5

/**
 * A button's label over `under` while its press is out: `muted`, or where that reads below `WAITING_TEXT_CONTRAST`,
 * `muted` moved toward `text` by the least that reaches it.
 */
export function waitingOver(muted: string, text: string, under: string): string {
  return contrastRatio(muted, under) >= WAITING_TEXT_CONTRAST
    ? muted
    : mixAtContrast(text, muted, under, WAITING_TEXT_CONTRAST)
}

/**
 * How a button's label draws in every look that sets a button's own type: how heavy each label is, and the text level
 * of a quiet button, which has no fill or border.
 */
export const BUTTON_LABEL = { weight: 500, quietLevel: 'supporting' } as const

const STATE_FILL_STEP = 1.06

/**
 * How far a hover or a press moves a fill, in every look, as the WCAG contrast of the fill on what it is drawn on. A
 * held control stands `step` past its hover, and no hover or held fill stands further off than a selected row's may,
 * so a hover stays one step under that. A control held down over a fill of its own, such as an open row, moves `step`
 * past that fill.
 */
export const STATE_FILL_CONTRAST = {
  step: STATE_FILL_STEP,
  hoverMax: SELECTED_FILL_CONTRAST.max / STATE_FILL_STEP,
  heldMax: SELECTED_FILL_CONTRAST.max,
}

/**
 * The text color's share in each state's fill, in the looks that mix it into the page as `SELECTED_FILL_SHARE` does. A
 * held closed row takes the fill it keeps once it is open. `heldOver` goes over the fill a control already has.
 */
export const STATE_FILL_SHARE = {
  hover: { light: 0.04, dark: 0.06 },
  held: SELECTED_FILL_SHARE,
  heldOver: { light: 0.03, dark: 0.02 },
}

/** How far a filled button moves toward the background, under the pointer and held down. */
export const FILLED_STATE_SHARE = { hover: 0.05, held: 0.08 }

/** `color` at the most alpha that keeps it within `max` contrast of `under`, as `#rrggbbaa`. Both are opaque. */
export function fillWithin(color: string, under: string, max: number): string {
  let [within, past] = [0, 256]
  while (past - within > 1) {
    const alpha = Math.floor((within + past) / 2)
    if (contrastRatio(fadedOver(color, under, alpha / 255), under) <= max) within = alpha
    else past = alpha
  }

  return `${color}${within.toString(16).padStart(2, '0')}`
}

/** Supporting text over `THEME_BACKGROUND`, in the terminal's light and dark palettes. */
export const SUPPORTING_TEXT = {
  dark: supportingOver(MUTED_TEXT.dark, THEME_TEXT.dark),
  light: supportingOver(MUTED_TEXT.light, THEME_TEXT.light),
}

/** Faint text over `THEME_BACKGROUND`, in the terminal's light and dark palettes. */
export const FAINT_TEXT = {
  dark: faintOver(MUTED_TEXT.dark, THEME_BACKGROUND.dark),
  light: faintOver(MUTED_TEXT.light, THEME_BACKGROUND.light),
}
