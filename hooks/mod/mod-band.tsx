import type { Elements, RenderElement, RenderInput, RenderSurface } from 'claude-code'

import { bandCounts, bandIdleText, bandOpenLabel, isStopOnCountLine, nothingMark } from '../../core/view/band'
import { bandStopLine, isResumable, resumeOf } from '../../core/view/banners'
import { isBlankLedger } from '../../core/domain/ledger'
import { setDemo } from './mod-demo'
import { drawnState, redraw } from './mod-drawn'
import { openInbox } from './mod-pane-open'
import type { Mod } from './mod-ports'
import { resumeNoteHere, sessionState } from './mod-state'
import { resume } from './mod-turns'
import { lookOf, paletteFor } from '../pane/palettes'
import { DOT, resumeLabel } from '../../core/view/rows'
import { RUNNING_MARK } from '../../core/view/help'
import { RUNNING_FRAME_MS } from '../../core/view/timing'
import { RUNNING_SVG_CELLS, runningSvg } from '../pane/desktop-svg'
import { DESKTOP_CELL_PT, DESKTOP_LINE_PT } from '../pane/pane-sizes'

let isBandFramePending = false

/**
 * Redraws the terminal band when the running mark's next frame starts on the clock, as the pane's frames do, so the two
 * marks change together. A desktop Svg moves on its own.
 */
function nextBandFrame(m: Mod, now: number) {
  if (isBandFramePending) return
  isBandFramePending = true
  m.clock.after(RUNNING_FRAME_MS - (now % RUNNING_FRAME_MS), () => {
    isBandFramePending = false
    void redraw(m)
  })
}

/**
 * Draws the band above the prompt: the inbox's counts with the Open inbox button, and the stop row with Resume when the session
 * stopped. `theirsOf` draws what the mods after this one put there.
 */
export async function band(
  m: Mod,
  e: RenderInput<'AbovePrompt'>,
  elements: Elements[RenderSurface],
  theirsOf: () => Promise<RenderElement>,
) {
  const { Box, Button, Text } = elements
  const [{ ledger, stop, view, ui, isDemo, showsDemoNotices, openDialog, now }, theme] = await Promise.all([
    drawnState(m),
    m.atoms.theme.read(),
  ])
  // A loading conversation may bring back saved rows, so the band waits for them before it reads that none wait.
  const isLoadingRows = sessionState.isConversationLoading && isBlankLedger(ledger)
  if (!stop && isLoadingRows) return theirsOf()
  // Every mod shares the band, and a tree without the drawing from next(e)
  // hides what the mods after this one draw there.
  const drawnAfter = await theirsOf()
  // The Claude app leaves 12 pt over each later child of the band's column, and over the engine's own element too, which
  // draws nothing here (app 20.3155.1, Claude Code 2.1.358).
  const theirs = drawnAfter.type === 'engine' ? null : drawnAfter
  const pal = paletteFor(theme, lookOf(e.surface))
  const counts = bandCounts(view).map(c => (
    <Text>
      <Text>{c.label} </Text>
      <Text color={pal.tone[c.id] ?? pal.mark[c.id]}>{c.count}</Text>
    </Text>
  ))
  const look = lookOf(e.surface)
  const nothing = bandIdleText(view.sync.ledger, { agent: 'Claude', kind: openDialog })
  const isStopFirst = isStopOnCountLine(stop, counts.length)
  const isChecking = counts.length === 0 && stop === null && nothing.isChecking
  if (isChecking && look === 'terminal') nextBandFrame(m, now)
  const Svg = look === 'desktop' && 'Svg' in elements ? elements.Svg : null
  // The mark's place stays while it is hidden, so the text does not move.
  const desktopMark =
    Svg && counts.length === 0 && stop === null ? (
      <Box width={RUNNING_SVG_CELLS} height={1} flexShrink={0} marginLeft={1}>
        {isChecking ? (
          <Svg
            source={runningSvg(now)}
            alt={RUNNING_MARK}
            width={RUNNING_SVG_CELLS * DESKTOP_CELL_PT}
            height={DESKTOP_LINE_PT}
          />
        ) : null}
      </Box>
    ) : null

  // An API error or a lost process resumes from [Resume], which keeps its key while it sends, so the desktop app keeps
  // the band's focus.
  const canResume = stop !== null && isResumable(stop)
  const resumed = resumeOf(stop, view.lastActions, view.turns.turnsStarted)
  const note = canResume ? resumeNoteHere(stop.at, view.turns.turnsStarted, resumed) : null
  const isNoteOwnRow = note !== null && e.surface === 'desktop' && e.props.maxRows > (isStopFirst ? 1 : 2)
  const said = stop && bandStopLine(stop, 'claude-code', now, canResume)
  const noteText = note ? (
    note.tone === 'error' ? (
      <Text color="error">{note.text}</Text>
    ) : (
      <Text dimColor>{note.text}</Text>
    )
  ) : null
  const stopText = said ? (
    <Text wrap="truncate-end">
      <Text color="error">{said.lead}</Text>
      {said.why ? ` ${said.why}` : null}
      {said.fix ? <Text dimColor> {said.fix}</Text> : null}
      {noteText && !isNoteOwnRow ? <Text> {noteText}</Text> : null}
    </Text>
  ) : null
  const resumeButton = canResume ? (
    <Button key="resume" label={resumeLabel(resumed.isSent)} onPress={() => void resume(m)} />
  ) : null

  // On desktop a native button is taller than
  // a line of text, so the text sits level with its top.
  const countLine = (
    <Box flexDirection="row" alignItems="flex-start" gap={1}>
      <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="row">
        {isStopFirst ? (
          stopText
        ) : (
          <Text wrap="truncate-end">
            {showsDemoNotices ? <Text dimColor>Demo: </Text> : null}
            {counts.length > 0
              ? counts.flatMap((p, n) => (n === 0 ? [p] : [<Text dimColor>{DOT}</Text>, p]))
              : [
                  <Text dimColor>{nothing.text}</Text>,
                  ...(Svg ? [] : [<Text dimColor>{nothingMark(isChecking, now)}</Text>]),
                ]}
          </Text>
        )}
        {desktopMark}
      </Box>
      {isStopFirst ? resumeButton : null}
      {showsDemoNotices ? <Button key="hide-demo" label="Hide demo" onPress={() => void setDemo(m, false)} /> : null}
      <Button
        key="open-inbox"
        label={bandOpenLabel(ui.shownSince !== null)}
        onPress={() => void openInbox(m, isDemo, e.surface)}
      />
    </Box>
  )
  const stopLine =
    stopText !== null && !isStopFirst && e.props.maxRows > 1 ? (
      <Box flexDirection="row" alignItems="flex-start" gap={1}>
        <Box flexShrink={1} minWidth={0}>
          {stopText}
        </Box>
        {resumeButton}
      </Box>
    ) : null

  return (
    <Box flexDirection="column">
      {countLine}
      {stopLine}
      {isNoteOwnRow ? noteText : null}
      {theirs}
    </Box>
  )
}
