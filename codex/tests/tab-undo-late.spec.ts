import { test } from 'node:test'
import { undoRegrows } from './tab-undo-regrow'

test('an Undo pressed once the settled form shows fades that form out from what it showed, holds the height until that form shows faint, then grows from rest with its panel faint and fades the panel in as the space nearly opens', context =>
  undoRegrows(context, 25))
