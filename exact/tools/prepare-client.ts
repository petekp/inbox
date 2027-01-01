import { isGoalBarShown } from '../../core/view/goal-bar'
import { isSteppedIn, partPt, ROW_PARTS } from '../../core/view/row-parts'
import { ENTER_FADE_MS, LEAVE_FADE_MS, SLIDE_PX, titleChange } from '../../core/view/row-motion'
import { FIRST_LINE_END_PT, SCROLL_FADE_PT } from '../../core/view/scroll-fades'
import { NEW_HOLD_MS, TINT_MS, TITLE_TINT } from '../../core/view/arrivals'
import { HEIGHT_SPRING } from '../../core/view/springs'
import {
  ANSWER_REACH_PT,
  CENTERED_MARK_LEFT_PT,
  CONTROL_GAP_PT,
  CONTROL_REACH_PT,
  RESULT_BUTTON_RING_PT,
  RESULT_PICTURE_RADIUS_PT,
  EMPTY_AREA,
  EMPTY_TITLE,
  FILL_INSET_PT,
  FILL_PAD_X_PT,
  FILL_RADIUS_PT,
  ITEM_GAP_PT,
  LINE_LEADING_PT,
  LINE_PT,
  MARK_PT,
  OPEN_ARM_GAP_PT,
  OPEN_TRUNK_TOP_PT,
  OPEN_TRUNK_X_PT,
  PATH_MARK_CLEAR_PT,
  PROJECT_ICON_PT,
  PROJECT_ICON_RADIUS_PT,
  PROJECT_TEXT_PT,
  ROW_PAD_PT,
  RESPONSE_GAP_PT,
  RESPONSE_ICON_PT,
  SECTION_GAP_PT,
  TEXT_PILL_PAD_X_PT,
  WIDEST_AGES,
} from '../../core/view/layout'
import { RESPONSE_ARROW, RESPONSE_ARROW_D, RESPONSE_NAME, responseLine, resultWordsPt } from '../../core/view/response'
import {
  BUTTON_LABEL,
  DARK_TONES,
  fadedOver,
  faintAtContrast,
  LIGHT_TONES,
  MUTED_TEXT,
  FILLED_STATE_SHARE,
  SELECTED_FILL_SHARE,
  STATE_FILL_SHARE,
  supportingOver,
  THEME_BACKGROUND,
  THEME_TEXT,
  waitingOver,
} from '../../core/view/tones'
import { systemTextPt } from '../../core/view/text-width'
import { panelWaitMs, SPACE_OPEN_MS } from './motion-rules'
import { resolve } from 'node:path'

const MIN_TEXT_CONTRAST = 4.5
/** How strong a button draws while another button's press holds it. Every label still reads at 4.5:1. */
const HELD_STRENGTH = 0.75
const AGE_TEXT_PT = 12
/** `systemTextPt` measures 13-point text. */
const AGE_ROOM_PT = Math.ceil((Math.max(...WIDEST_AGES.map(systemTextPt)) * AGE_TEXT_PT) / 13)
const lightDark = (light: string, dark: string) => `light-dark(${light}, ${dark})`

export function buildForma(): string {
  const lightBg = '#ffffff'
  const darkBg = THEME_BACKGROUND.dark
  const lightInk = '#1f1f1f'
  const darkInk = THEME_TEXT.dark
  const lightMuted = MUTED_TEXT.light
  const darkMuted = MUTED_TEXT.dark
  const mix = (lShare: number, dShare: number, lUnder = lightBg, dUnder = darkBg) =>
    lightDark(fadedOver(lightInk, lUnder, lShare), fadedOver(darkInk, dUnder, dShare))
  const { hover, held, heldOver } = STATE_FILL_SHARE
  const lightRaised = fadedOver(lightInk, lightBg, 0.09)
  const darkRaised = fadedOver(darkInk, darkBg, 0.11)
  const tint = (ink: string, share: number) =>
    `${ink}${Math.round(share * 255)
      .toString(16)
      .padStart(2, '0')}`
  const lightSelected = fadedOver(lightInk, lightBg, SELECTED_FILL_SHARE.light)
  const darkSelected = fadedOver(darkInk, darkBg, SELECTED_FILL_SHARE.dark)

  const toneTokens = (
    [
      'needsYou',
      'issue',
      'findings',
      'tasks',
      'prs',
      'done',
      'success',
      'opportunity',
      'working',
      'error',
      'errorMark',
      'key',
    ] as const
  ).map(name => `  tone.${name} = ${lightDark(LIGHT_TONES[name], DARK_TONES[name])}`)

  const bannerTokens = (
    [
      ['error', LIGHT_TONES.error, DARK_TONES.error],
      ['warning', LIGHT_TONES.needsYou, DARK_TONES.needsYou],
      ['notice', LIGHT_TONES.key, DARK_TONES.key],
      ['ask', LIGHT_TONES.key, DARK_TONES.key],
    ] as const
  ).flatMap(([name, lightTone, darkTone]) => [
    `  banner.${name}.fill = ${lightDark(fadedOver(lightTone, lightBg, 0.09), fadedOver(darkTone, darkBg, 0.09))}`,
    `  banner.${name}.line = ${lightDark(fadedOver(lightTone, lightBg, 0.3), fadedOver(darkTone, darkBg, 0.3))}`,
  ])

  return [
    'forma brand',
    '',
    'theme',
    `  secondary-label = ${lightDark(lightMuted, darkMuted)}`,
    `  AccentColor = ${lightDark(LIGHT_TONES.key, DARK_TONES.key)}`,
    `  surface.bg = ${lightDark(lightBg, darkBg)}`,
    `  surface.rail = ${lightDark('#f7f7f8', '#1c1c1e')}`,
    `  surface.raised = ${lightDark(lightRaised, darkRaised)}`,
    `  surface.selected = ${lightDark(lightSelected, darkSelected)}`,
    `  surface.soft = ${mix(0.08, 0.12)}`,
    `  surface.hover = ${lightDark(tint(lightInk, hover.light), tint(darkInk, hover.dark))}`,
    `  surface.pressed = ${lightDark(tint(lightInk, held.light), tint(darkInk, held.dark))}`,
    `  surface.bg-hover = ${mix(hover.light, hover.dark)}`,
    `  surface.bg-pressed = ${mix(held.light, held.dark)}`,
    `  surface.selected-pressed = ${mix(heldOver.light, heldOver.dark, lightSelected, darkSelected)}`,
    `  surface.raised-hover = ${mix(hover.light, hover.dark, lightRaised, darkRaised)}`,
    `  surface.raised-pressed = ${mix(held.light, held.dark, lightRaised, darkRaised)}`,
    `  surface.primary-hover = ${mix(1 - FILLED_STATE_SHARE.hover, 1 - FILLED_STATE_SHARE.hover)}`,
    `  surface.primary-pressed = ${mix(1 - FILLED_STATE_SHARE.held, 1 - FILLED_STATE_SHARE.held)}`,
    `  border.key = ${mix(0.28, 0.28)}`,
    `  border.input = ${mix(0.15, 0.15)}`,
    `  tree.row = ${mix(0.32, 0.32, lightSelected, darkSelected)}`,
    `  tree.status = ${mix(0.2, 0.2)}`,
    `  ink.primary = ${lightDark(lightInk, darkInk)}`,
    `  ink.supporting = ${lightDark(supportingOver(lightMuted, lightInk), supportingOver(darkMuted, darkInk))}`,
    `  ink.muted = ${lightDark(lightMuted, darkMuted)}`,
    `  ink.faint = ${lightDark(faintAtContrast(lightMuted, lightSelected, MIN_TEXT_CONTRAST), faintAtContrast(darkMuted, darkSelected, MIN_TEXT_CONTRAST))}`,
    `  ink.waiting = ${lightDark(waitingOver(lightMuted, lightInk, lightSelected), waitingOver(darkMuted, darkInk, darkSelected))}`,
    `  ink.age = ${lightDark(fadedOver(lightMuted, lightBg, 0.9), fadedOver(darkMuted, darkBg, 0.85))}`,
    `  ink.on-primary = ${lightDark(lightBg, darkBg)}`,
    `  ink.changed = ${lightDark(fadedOver(LIGHT_TONES.key, lightInk, TITLE_TINT), fadedOver(DARK_TONES.key, darkInk, TITLE_TINT))}`,
    ...toneTokens,
    ...bannerTokens,
    '',
  ].join('\n')
}

const TITLE_LEVEL_TEST = ([...ROW_PARTS, 'prText'] as const)
  .filter(part => !isSteppedIn(part, 'answers'))
  .map(part => `part == "${part}"`)
  .join(' or ')

export async function prepareClient(): Promise<void> {
  const layout = `${HEIGHT_SPRING.response}ms cubic-bezier(0.22, 1, 0.36, 1)`
  const motion = [
    'keyframes inboxEnter',
    `  from opacity=0 translate="0px -${SLIDE_PX}px"`,
    '  to opacity=1 translate="0px 0px"',
    '',
    'keyframes panelEnter',
    '  from opacity=0',
    '',
    // A web page keeps an animation going while its name stays, so a move that takes over another needs its own.
    'keyframes settledEnter',
    '  from opacity=0',
    '',
    'keyframes inboxLeave',
    '  to opacity=0',
    '',
    'keyframes fillLeave',
    '  from background-color="surface.selected"',
    '  to opacity=0 background-color="surface.selected"',
    '',
    'keyframes rowLeave',
    `  to opacity=0 translate="0px -${SLIDE_PX}px"`,
    '',
    'keyframes fadeIn',
    '  from opacity=0',
    '  to opacity=1',
    '',
    // iOS holds a step at an animation's end just short of its value, so these step halfway through (`titleUpper`).
    ...['openTitle', 'closedTitle'].flatMap(move =>
      [
        { shows: 'Show', from: 0, to: 1 },
        { shows: 'Hide', from: 1, to: 0 },
      ].flatMap(({ shows, from, to }) => [
        `keyframes ${move}${shows}`,
        `  from opacity=${from}`,
        `  50% opacity=${to}`,
        `  to opacity=${to}`,
        '',
      ]),
    ),
    'keyframes heldFade',
    '  from opacity=1',
    '',
    'keyframes changedFade',
    '  from color="ink.changed"',
    `  ${Math.round((NEW_HOLD_MS / TINT_MS) * 100)}% color="ink.changed"`,
    '  to color="ink.primary"',
    '',
    'keyframes runningPulse',
    '  50% opacity=0.3',
    '',
    // With `holds`, every box keeps its place and size until what leaves has faded out.
    `fn rowLayout(still: bool, holds: bool): string = still ? "none" : holds ? "${layout} ${LEAVE_FADE_MS}ms" : "${layout}"`,
    `fn partSlide(still: bool, holds: bool): string = still ? "none" : holds ? "translate ${layout} ${LEAVE_FADE_MS}ms" : "translate ${layout}"`,
    `fn rowLayoutLasts(): number = ${LEAVE_FADE_MS + HEIGHT_SPRING.response}`,
    `fn rowPanelEntry(still: bool, opening: bool, waits: bool): string = still or not opening ? "none" : waits ? "panelEnter ${ENTER_FADE_MS}ms ease-out ${panelWaitMs(true)}ms both" : "panelEnter ${ENTER_FADE_MS}ms ease-out ${panelWaitMs(false)}ms both"`,
    `fn rowSettledEntry(still: bool, settling: bool): string = still or not settling ? "none" : "settledEnter ${ENTER_FADE_MS}ms ease-out ${LEAVE_FADE_MS}ms both"`,
    // A title's upper lines wait in one form, then take the other in one draw.
    `fn titleUpper(shows: bool, opening: bool, waits: bool): string = \`\${opening ? "openTitle" : "closedTitle"}\${shows ? "Show" : "Hide"} \${opening ? (waits ? ${2 * titleChange(true, panelWaitMs(true)).upperAt} : ${2 * titleChange(true, panelWaitMs(false)).upperAt}) : ${2 * titleChange(false).upperAt}}ms step-end both\``,
    `fn titleLowerEntry(still: bool, opening: bool, fromWhole: bool, waits: bool): string = opening and fromWhole and not still ? "panelEnter ${titleChange(true).lower.ms}ms ease-out both" : rowPanelEntry(still, opening, waits)`,
    // The line under a closing title waits for the open form to leave, when that form showed.
    `fn closedLineEntry(still: bool, closing: bool, waits: bool): string = still or not closing ? "none" : waits ? rowSettledEntry(still, true) : "panelEnter ${ENTER_FADE_MS}ms ease-out both"`,
    // A kept line cut for its ending says less than the closed line, so it leaves once that line shows.
    `fn keptLineLeave(closing: bool): string = closing ? "inboxLeave ${LEAVE_FADE_MS}ms ease-out ${LEAVE_FADE_MS + ENTER_FADE_MS}ms both" : "none"`,
    // An animation keeps its delay when the button is drawn anew. A transition would dim it at once.
    `fn heldDim(held: bool): string = held ? "heldFade ${ENTER_FADE_MS}ms ease-out 1000ms both" : "none"`,
    `fn heldStrength(held: bool): number = held ? ${HELD_STRENGTH} : 1`,
    `fn rowBgFade(still: bool): string = still ? "none" : "background-color ${LEAVE_FADE_MS}ms ease-out"`,
    `fn rowEntry(still: bool, arriving: bool, waits: bool): string = still or not arriving ? "none" : waits ? "inboxEnter ${ENTER_FADE_MS}ms ease-out ${LEAVE_FADE_MS + SPACE_OPEN_MS}ms both" : "inboxEnter ${ENTER_FADE_MS}ms ease-out ${SPACE_OPEN_MS}ms both"`,
    `fn rowFillEntry(still: bool): string = still ? "none" : "fadeIn ${LEAVE_FADE_MS}ms ease-out both"`,
    `fn rowFillExit(still: bool): string = still ? "none" : "fillLeave ${LEAVE_FADE_MS}ms ease-out both"`,
    `fn rowExit(still: bool): string = still ? "none" : "inboxLeave ${LEAVE_FADE_MS}ms ease-out both"`,
    `fn rowLeave(still: bool): string = still ? "none" : "rowLeave ${LEAVE_FADE_MS}ms ease-out both"`,
    `fn endRoomClose(still: bool, holds: bool): string = still or holds ? "none" : "height ${layout}"`,
    `fn barFade(still: bool): string = still ? "none" : "opacity ${ENTER_FADE_MS}ms ease-out"`,
    `fn barSlide(still: bool): string = still ? "none" : "translate ${layout}, background-color ${layout}"`,
    'fn markPulse(still: bool, running: bool): string = still or not running ? "none" : "runningPulse 1800ms ease-in-out infinite"',
    `fn changedTint(still: bool, tinted: bool): string = still or not tinted ? "none" : "changedFade ${TINT_MS}ms ease-in-out"`,
    `fn tintLasts(): number = ${TINT_MS}`,
    `fn trunkClear(): number = ${PATH_MARK_CLEAR_PT}`,
    'fn nameBasis(room: number, compact: bool): number = compact ? room : room * 14 / 13',
    `fn textPillInset(times: number): number = times * ${TEXT_PILL_PAD_X_PT}`,
    `fn fillInset(times: number): number = times * ${FILL_INSET_PT}`,
    `fn fillPad(): number = ${FILL_PAD_X_PT}`,
    `fn itemPad(): number = ${ITEM_GAP_PT / 2}`,
    `fn fillRadius(): number = ${FILL_RADIUS_PT}`,
    `fn heldNoteMargin(held: bool): number = held ? ${ITEM_GAP_PT - SECTION_GAP_PT} : 0`,
    `fn ageSize(): number = ${AGE_TEXT_PT}`,
    `fn ageRoom(): number = ${AGE_ROOM_PT}`,
    `fn centeredMarkLeft(): number = ${CENTERED_MARK_LEFT_PT}`,
    `fn controlReach(): number = ${CONTROL_REACH_PT}`,
    `fn answerReach(): number = ${ANSWER_REACH_PT}`,
    `fn partStep(part: string, connected: bool): number = not connected or ${TITLE_LEVEL_TEST} ? 0 : ${MARK_PT}`,
    `fn emptyArea(room: number, above: number, isOverList: bool): number = max(${EMPTY_AREA.leastPt}, isOverList ? room * ${EMPTY_AREA.share} : room - above - ${SCROLL_FADE_PT.bottom})`,
    `fn emptyTitleSize(): string = "${EMPTY_TITLE.scale}em"`,
    `fn emptyTitleLine(): number = ${EMPTY_TITLE.lineShare}`,
    `fn emptyTitleWeight(): number = ${EMPTY_TITLE.weight}`,
    `fn projectIcon(): number = ${PROJECT_ICON_PT}`,
    `fn projectIconRadius(): number = ${PROJECT_ICON_RADIUS_PT}`,
    `fn projectText(): number = ${PROJECT_TEXT_PT}`,
    `fn projectPad(): number = ${ROW_PAD_PT}`,
    `fn controlGap(): number = ${CONTROL_GAP_PT}`,
    `fn resultRadius(): number = ${RESULT_PICTURE_RADIUS_PT}`,
    `fn resultRing(): number = ${RESULT_BUTTON_RING_PT}`,
    // The button is taller than the line above it, so it waits until the rows below have made its room.
    `fn undoEntry(still: bool, settling: bool): string = still or not settling ? "none" : "settledEnter ${ENTER_FADE_MS}ms ease-out ${LEAVE_FADE_MS + SPACE_OPEN_MS}ms both"`,
    `fn spentUndo(): string = "inboxLeave ${LEAVE_FADE_MS}ms ease-out both"`,
    `fn undoGap(): number = ${partPt('result', 'undo')}`,
    `fn undoRoom(): number = ${LINE_LEADING_PT}`,
    `fn scrollFadeTop(): number = ${SCROLL_FADE_PT.top}`,
    `fn scrollFadeBottom(): number = ${SCROLL_FADE_PT.bottom}`,
    `fn firstLineEnd(): number = ${FIRST_LINE_END_PT}`,
    `fn openTrunk(): number = ${OPEN_TRUNK_X_PT}`,
    `fn openTrunkTop(): number = ${OPEN_TRUNK_TOP_PT}`,
    `fn openArmEnd(): number = ${MARK_PT - OPEN_ARM_GAP_PT}`,
    `fn buttonWeight(): number = ${BUTTON_LABEL.weight}`,
    `fn quietLabelInk(): string = "ink.${BUTTON_LABEL.quietLevel}"`,
    `fn responseLead(): string = ${JSON.stringify(responseLine(''))}`,
    `fn resultWords(line: string): number = line.startsWith(responseLead()) ? ${resultWordsPt(responseLine(''))} : ${resultWordsPt('')}`,
    `fn responseName(): string = ${JSON.stringify(RESPONSE_NAME)}`,
    `fn responseArrow(): string = ${JSON.stringify(RESPONSE_ARROW_D)}`,
    `fn responseStroke(): number = ${RESPONSE_ARROW.stroke}`,
    `fn responseIcon(): number = ${RESPONSE_ICON_PT}`,
    `fn responseGap(): number = ${RESPONSE_GAP_PT}`,
    `fn responseIconTop(): number = ${(LINE_PT - RESPONSE_ICON_PT) / 2}`,
    `fn showsGoalBar(typing: bool, saving: bool): bool = typing ? ${isGoalBarShown('typing')} : saving ? ${isGoalBarShown('saving')} : ${isGoalBarShown(null)}`,
    '',
  ].join('\n')
  const formaPath = resolve(import.meta.dir, '../app.forma')
  const forma = buildForma()
  if (
    (await Bun.file(formaPath)
      .text()
      .catch(() => null)) !== forma
  )
    await Bun.write(formaPath, forma)
  const motionPath = resolve(import.meta.dir, '../motion.contract')
  if (
    (await Bun.file(motionPath)
      .text()
      .catch(() => null)) !== motion
  )
    await Bun.write(motionPath, motion)
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, 'client-rules.ts')],
    target: 'browser',
    format: 'esm',
  })
  if (!built.success || built.outputs.length !== 1)
    throw new Error(`Client rules could not be built: ${built.logs.join('\n')}`)
  const path = resolve(import.meta.dir, '../client-shared.js')
  const text = await built.outputs[0]!.text()
  const previous = await Bun.file(path)
    .text()
    .catch(() => null)
  if (previous !== text) await Bun.write(path, text)
}

if (import.meta.main) await prepareClient()
