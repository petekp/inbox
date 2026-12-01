import { test } from 'node:test'
import { undoRegrows } from './tab-undo-regrow'

test('an Undo pressed once the row has started to shrink shows its panel faint as the row grows back, and fades it in only as the space nearly opens', context =>
  undoRegrows(context, 120))
