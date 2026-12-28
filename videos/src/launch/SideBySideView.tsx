import { AbsoluteFill, Easing, interpolate, OffthreadVideo, staticFile } from 'remotion'
import { AppLabel } from '../shared/AppLabel'
import { Caption } from '../shared/Caption'
import { isCaptured } from '../shared/captures'
import { Footage } from '../shared/Footage'
import type { Segment } from '../shared/Footage'
import { between, clamp01, easeInOut, fit } from '../shared/geometry'
import type { Point } from '../shared/geometry'
import { BAND, PICTURE } from '../shared/layout'
import { Pointer } from '../shared/Pointer'
import { pointerMarks, stateAt } from '../shared/states'
import { continuing } from '../shared/terminal-time'
import { END_CARD_LEAD, FPS, frames, HEIGHT, WIDTH } from '../shared/video'
import { label, Picture } from './Picture'
import { TAKE_INFO, toClip } from './SoloView'
import { COLUMNS, takeClip, WINDOW_CORNER, WINDOWS } from './timeline'
import type { Placed, SideBySideBeat, SoloBeat } from './timeline'

/** The space around each window in beat 12's wide shot, as a share of the window's width. */
const WIDE_MARGIN = 0.05

/** The share of its column's width each app's rows fill once beat 12 has pushed in. */
const ROWS_SHARE = 0.9
/** The space above the tabs once beat 12 has pushed in, in pixels. */
const ROWS_TOP = 36
/** How far above its window an app's label sits in beat 12's wide shot, to the label's middle, in pixels. */
const LABEL_GAP = 44
/**
 * The drawn pointer fades out in place this long after the last click, in seconds. In the takes it moves off the rows,
 * which here would carry it out of its column.
 */
const POINTER_LEAVES = { after: 0.25, fades: 0.3 }
/** How long the four columns take to slide in as beat 11's window slides off, in seconds. */
const SLIDE_IN = 1.2
/** How far beat 11's window slides, in pixels: just out of the frame, so the columns close up behind it. */
const SLIDE_OUT = 1640

/**
 * Beat 12. When it follows a recorded beat, that beat's window leaves to the left with the four columns
 * right behind it, so there is a window on screen all through the change.
 */
export function SideBySideView(props: {
  beat: SideBySideBeat
  previous: Placed | undefined
  t: number
  hasCaptions: boolean
}) {
  const { beat, previous, t, hasCaptions } = props
  const width = WIDTH / COLUMNS.length
  const height = HEIGHT - BAND
  const fromSolo = previous?.kind === 'solo' ? previous : undefined
  const before = fromSolo && continuing(fromSolo.footage, fromSolo.length)
  const arrived = fromSolo ? easeInOut((t - (beat.landAt - SLIDE_IN)) / SLIDE_IN) : 1
  return (
    <AbsoluteFill>
      {fromSolo && before && arrived < 1 && <Leaving solo={fromSolo} footage={before} shift={-arrived * SLIDE_OUT} />}
      {COLUMNS.map((look, i) => {
        const window = WINDOWS[look]
        const take = beat.takes?.[look]
        const takeStart = take === undefined ? undefined : TAKE_INFO[take]?.beatStartsAt
        const isRecorded = take !== undefined && takeStart !== undefined && isCaptured(takeClip(take))
        const startsAt = beat.pushInAt + i * beat.stagger
        const progress = interpolate(t, [startsAt, startsAt + beat.pushInLength], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.inOut(Easing.cubic),
        })
        const margin = window.width * WIDE_MARGIN
        const whole = { x: -margin, y: -margin, w: window.width + 2 * margin, h: window.height + 2 * margin }
        // Each app's rows end at the same width, with the top of its tabs at the same height, so the four line up.
        // A window that would end inside its column is drawn a little larger, so its bottom edge stays out of the frame.
        const toBottom = window.height - WINDOW_CORNER - window.rows.y
        const span = Math.min(window.rows.w / ROWS_SHARE, (toBottom * width) / (height - ROWS_TOP))
        const rows = {
          x: window.rows.x - (span - window.rows.w) / 2,
          y: window.rows.y - (ROWS_TOP * span) / width,
          w: span,
          h: (span * height) / width,
        }
        const shown = between(whole, rows, progress)
        const { scale, x, y } = fit({ x: 0, y: 0, w: width, h: height }, shown)
        // As the end card starts, each column's rows dim, blur and sink back, left first, as its streams pull out.
        const fading = easeInOut((t - (beat.length - END_CARD_LEAD) - i * 0.12) / 0.6)
        const map = toClip(isRecorded ? take : undefined, window.width)
        const onScreen = (p: Point) => {
          const c = map(p)
          return { x: x + c.x * scale, y: y + c.y * scale }
        }
        const states = beat.states[look]
        const clicks = pointerMarks(states, onScreen).filter(c => c.press !== false)
        const pointerLeft = clamp01((t - (clicks.at(-1)?.at ?? Infinity) - POINTER_LEAVES.after) / POINTER_LEAVES.fades)
        return (
          <div
            key={look}
            style={{
              position: 'absolute',
              inset: 0,
              opacity: 1 - fading,
              filter: fading > 0 ? `blur(${fading * 12}px) brightness(${1 - 0.5 * fading})` : undefined,
              transformOrigin: `${(i + 0.5) * width}px ${BAND + height / 2}px`,
              transform: `translateX(${(1 - arrived) * WIDTH}px) scale(${1 - 0.06 * fading})`,
            }}
          >
            <AppLabel
              {...label(look)}
              left={i * width}
              width={width}
              middle={Math.max(BAND / 2, BAND + y - LABEL_GAP)}
            />
            <div style={{ position: 'absolute', left: i * width, top: BAND, width, height, overflow: 'hidden' }}>
              <div
                style={{
                  position: 'absolute',
                  width: window.width,
                  height: window.height,
                  borderRadius: WINDOW_CORNER,
                  overflow: 'hidden',
                  transformOrigin: '0 0',
                  transform: `translate(${x}px, ${y}px) scale(${scale})`,
                }}
              >
                {isRecorded ? (
                  <OffthreadVideo
                    src={staticFile(takeClip(take))}
                    trimBefore={frames(takeStart, FPS)}
                    muted
                    style={{ width: window.width, height: window.height, display: 'block' }}
                  />
                ) : (
                  <Picture
                    look={look}
                    state={stateAt(states, t)}
                    t={t}
                    width={window.width}
                    height={window.height}
                    inbox={window.inbox}
                  />
                )}
              </div>
              {t >= startsAt + beat.pushInLength && (
                <div style={{ opacity: 1 - pointerLeft }}>
                  <Pointer from={onScreen(beat.pointerFrom[look])} clicks={clicks} t={t} />
                </div>
              )}
            </div>
          </div>
        )
      })}
      {hasCaptions && (
        <Caption text={beat.caption} t={t} from={beat.captionFrom} to={beat.length - END_CARD_LEAD + 0.3} />
      )}
    </AbsoluteFill>
  )
}

/** The beat before's window, whole in the picture above the caption band, `shift` pixels from its place. */
function Leaving({ solo, footage, shift }: { solo: SoloBeat; footage: Segment; shift: number }) {
  const window = WINDOWS[solo.look]
  const at = fit(PICTURE, { x: 0, y: 0, w: window.width, h: window.height })
  const map = toClip(footage.take, window.width)
  const lastMove = solo.states.findLast(s => s.move ?? s.click)
  const rest = map(lastMove?.move ?? lastMove?.click ?? solo.pointerFrom)
  return (
    <AbsoluteFill style={{ transform: `translateX(${shift}px)` }}>
      <AppLabel {...label(solo.look)} left={0} width={WIDTH} />
      <div
        style={{
          position: 'absolute',
          width: window.width,
          height: window.height,
          borderRadius: WINDOW_CORNER,
          overflow: 'hidden',
          transformOrigin: '0 0',
          transform: `translate(${at.x}px, ${at.y}px) scale(${at.scale})`,
        }}
      >
        <Footage segments={[footage]} length={SLIDE_IN} width={window.width} height={window.height} clip={takeClip} />
      </div>
      <Pointer from={{ x: at.x + rest.x * at.scale, y: at.y + rest.y * at.scale }} clicks={[]} t={0} />
    </AbsoluteFill>
  )
}
