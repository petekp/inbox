import * as tones from '../../../core/view/tones'
import page from '../../../codex/src/tab.html' with { type: 'text' }
declare const __host: any, __css: any
const vars = (t: any, mode: 'light' | 'dark') =>
  [
    '--key: ' + t.key,
    '--amber: ' + t.needsYou,
    '--findings: ' + t.findings,
    '--tasks: ' + t.tasks,
    '--prs: ' + t.prs,
    '--done: ' + t.done,
    '--success: ' + t.success,
    '--opportunity: ' + t.opportunity,
    '--error: ' + t.error,
    '--error-mark: ' + t.errorMark,
    '--supporting-share: ' + tones.SUPPORTING_TEXT_SHARE * 100 + '%',
    '--selected-share: ' + tones.SELECTED_FILL_SHARE[mode] * 100 + '%',
    '--hover-share: ' + tones.STATE_FILL_SHARE.hover[mode] * 100 + '%',
    '--held-share: ' + tones.STATE_FILL_SHARE.held[mode] * 100 + '%',
    '--held-over-share: ' + tones.STATE_FILL_SHARE.heldOver[mode] * 100 + '%',
    '--filled-hover-share: ' + tones.FILLED_STATE_SHARE.hover * 100 + '%',
    '--filled-held-share: ' + tones.FILLED_STATE_SHARE.held * 100 + '%',
  ].join('; ') + ';'
__host.html = (page as any as string)
  .replace(/\/\*TAB_CSS:([\w-]+)\*\//g, (_: string, n: string) => __css[n])
  .replaceAll('/*TONES:light*/', vars(tones.LIGHT_TONES, 'light'))
  .replaceAll('/*TONES:dark*/', vars(tones.DARK_TONES, 'dark'))
