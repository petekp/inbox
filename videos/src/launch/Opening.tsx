import { AbsoluteFill, Easing, Img, staticFile } from 'remotion'
import { GEIST_MONO, SANS } from '../shared/fonts'
import { clamp01, fit } from '../shared/geometry'
import type { Rect } from '../shared/geometry'
import { OPENING, WINDOWS } from './timeline'
import type { Look } from './timeline'

const WORD = 'inbox'
const LINE = ['One place for your', 'agent to ask you.']

const easeIn = (p: number) => Easing.in(Easing.cubic)(clamp01(p))

/**
 * The video's first picture. A page shows a video's first frame until someone plays it, so frame 0 is a whole picture: the
 * name and what it does on the left, and one open question on the right, clear of a play button in the middle.
 */
export function Opening({ t }: { t: number }) {
  const leaving = easeIn((t - OPENING.leavesAt) / OPENING.leaves)
  if (leaving >= 1) return null
  return (
    <AbsoluteFill style={{ opacity: 1 - leaving }}>
      <div style={{ position: 'absolute', left: 112, top: 268, transform: `translateX(${-60 * leaving}px)` }}>
        <Word size={220} />
        <div style={{ marginTop: 36, fontFamily: SANS, fontSize: 76, fontWeight: 600, lineHeight: 1.18 }}>
          {LINE.map(line => (
            <div key={line}>{line}</div>
          ))}
        </div>
      </div>
      <Pane
        look="herdr"
        crop={{ x: 1510, y: 176, w: 1085, h: 762 }}
        area={{ x: 1056, y: 266, w: 780, h: 548 }}
        shift={60 * leaving}
      />
    </AbsoluteFill>
  )
}

function Word({ size }: { size: number }) {
  return <div style={{ fontFamily: GEIST_MONO, fontWeight: 600, fontSize: size, lineHeight: 1 }}>{WORD}</div>
}

/** Part of an app's still with its first question open, `shift` pixels below its place. */
function Pane({ look, crop, area, shift }: { look: Look; crop: Rect; area: Rect; shift: number }) {
  const { width, height } = WINDOWS[look]
  const at = fit({ x: 0, y: 0, w: area.w, h: area.h }, crop)
  return (
    <div
      style={{
        position: 'absolute',
        left: area.x,
        top: area.y,
        width: area.w,
        height: area.h,
        overflow: 'hidden',
        borderRadius: 24,
        transform: `translateY(${shift}px)`,
        boxShadow: '0 0 0 2px rgba(255, 255, 255, 0.14), 0 30px 80px rgba(0, 0, 0, 0.55)',
      }}
    >
      <Img
        src={staticFile(`launch/stills/${look}/question.png`)}
        style={{ position: 'absolute', left: at.x, top: at.y, width: width * at.scale, height: height * at.scale }}
      />
    </div>
  )
}
