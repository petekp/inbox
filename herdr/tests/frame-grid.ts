/** The time between two frames that the Herdr frame harness draws. */
export const FRAME_MS = 16

/** The time, in ms from a run's start, of the first frame `framesOf` draws. The others follow every `FRAME_MS`. */
export const FIRST_FRAME_AT = -500

/** The time of the frame that draws what happened at `at`: the first frame at or after it. */
export const frameAt = (at: number): number => FIRST_FRAME_AT + Math.ceil((at - FIRST_FRAME_AT) / FRAME_MS) * FRAME_MS

/**
 * The opacity below which a stroke whose fade runs out, or a jump, shows nothing a person sees. Two strokes that fade out together
 * end their fades a frame apart, and one at 0.011 against one that has ended is no break (#1127's seed).
 */
export const SHOWN_OPACITY = 0.02
