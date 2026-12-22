/**
 * How far the edge of a regrowing space can cut a turned-back panel's last lines, in the last frames of the panel's
 * eased-in fade: at up to `TURN_BACK_CUT_OPACITY`, for at most `TURN_BACK_CUT_FRAMES` frames in a row, about 80 ms.
 * `docs/principles.md` sets these bounds. Any other text the edge of a moving space cuts shows under `CUT_OPACITY`.
 */
export const TURN_BACK_CUT_OPACITY = 0.45

export const TURN_BACK_CUT_FRAMES = 5

/** The name of a turned-back panel's eased-in fade (`turnBackFades`), which a look gives the animation that plays it. */
export const TURN_BACK_FADE = 'turn-back'
