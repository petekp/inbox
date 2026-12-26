import { zoomOf } from './heights'
import type { Theme } from './paint-theme'

/** How the look draws, by the person's theme and settings. */
export type PaintEnv = { t: Theme; mono: string; zoom: number }

/** What Herdr's `theme()` and `settings()` say of how the look draws. */
export function paintEnvOf(theme: unknown, settings: Record<string, unknown>): PaintEnv {
  const mono = (theme as { typography?: { mono?: string } }).typography?.mono ?? 'Menlo'

  return { t: theme as Theme, mono, zoom: zoomOf(settings) }
}
