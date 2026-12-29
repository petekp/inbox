import type { StyledWord } from './styled-words'
import type { Button } from './blocks'
import type { PressLine } from './press-line'

export type PictureSize = { width: number; height: number }

/** A picture as the page draws it: its copy in the app home, null until it is made, and its size in pixels if known. */
export type PointPicture = { path: string | null; size: PictureSize | null }

/**
 * How a button of a point shows what the person did: an OK they have not sent, one they sent, or the comment field it
 * opened.
 */
export type PointButton = Button & { shows: 'ok' | 'sentOk' | 'openField' | null }

/** One point of a question on its page: its words, what the agent changed since the answer, its picture and buttons. */
export type PointBlock = {
  kind: 'point'
  id: string
  /** Null on a comment whose point the agent removed. */
  number: number | null
  name: string
  text: string
  /** `text` as the words of its inline Markdown, which the page draws in place of `text`. */
  words?: StyledWord[]
  /** What the agent changed since the answer, and the words before. */
  change: string | null
  /** Why the picture the agent gave is not shown. */
  noPicture: string | null
  /** `turn` enlarges the picture, or takes it back to its place beside the words. */
  picture: (PointPicture & { isEnlarged: boolean; turn: Button }) | null
  buttons: PointButton[]
  /** The comment field its Comment button opens, and the field's placeholder. */
  fieldId: string
  hasComment: boolean
  hint: string
  /** What the last press on its open button did. */
  feedback: PressLine | null
  gapAbove: number
}

/** A point's comment as text while its field is closed. A press on it opens the field. */
export type PointCommentBlock = {
  kind: 'pointComment'
  id: string
  text: string
  isSent: boolean
  opensField: Button
  gapAbove: number
}

/** The question over its points, in the page's title size. */
export type PointsTitleBlock = { kind: 'pointsTitle'; id: string; text: string }

/** The buttons under the points, with why a Send did not go. */
export type PointsEndBlock = { kind: 'pointsEnd'; id: string; buttons: Button[]; note: string | null; gapAbove: number }
