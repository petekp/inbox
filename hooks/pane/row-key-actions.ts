import type { UiPressArgument } from 'claude-code'

import type { PressKind } from '../../types'
import { rowKeyPlan } from '../../core/view/action-plan'
import type { PlannedKey, PlannedOption } from '../../core/view/action-plan'
import { ACTION_GLYPHS } from './pane-keys'
import type { KeyAction, PressVia, RowKeyActions } from './pane-keys'
import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import type { ActionIcon, RowView } from '../../core/view/rows'

/** What a row's key actions do when pressed; the mod's engine supplies each. */
type RowKeyEffects = {
  runPress: (press: RowPress | PrPress, via: PressVia, kind: PressKind) => Promise<void>
  startTyping: (id: string) => Promise<void>
  discardReply: (id: string) => Promise<void>
  showAllOptions: (id: string) => void
}

const iconFields = (icon: ActionIcon | undefined): Pick<KeyAction, 'icon' | 'opens'> => {
  const glyph = icon && ACTION_GLYPHS[icon]

  return { ...(glyph ? { icon: glyph } : {}), ...(icon === 'open' ? { opens: true } : {}) }
}

export function rowKeyActions(fx: RowKeyEffects, r: RowView, isAllShown: boolean): RowKeyActions {
  const { id, item, finding } = r
  const keyAction = (k: PlannedKey): KeyAction => {
    switch (k.slot) {
      case 'retry':
        return {
          key: `retry-${id}`,
          label: k.label,
          icon: ACTION_GLYPHS[k.icon],
          emphasis: k.emphasis,
          kind: k.kind,
          onPress: press => fx.runPress(k.press, press, k.kind),
        }
      case 'allOptions':
        return {
          key: `all-options-${id}`,
          label: k.label,
          emphasis: k.emphasis,
          kind: 'view',
          ...(k.hotkey ? { hotkey: k.hotkey } : {}),
          onPress: () => fx.showAllOptions(id),
        }
      case 'choice': {
        const { action: a, hotkey } = k
        const p = a.press
        return {
          label: a.label,
          kind: a.kind,
          emphasis: a.emphasis,
          isOut: a.isOut,
          ...(hotkey ? { hotkey } : {}),
          onPress: (press: UiPressArgument) => fx.runPress(p, press, a.kind),
          ...iconFields(a.icon),
          key: p.action === 'step' ? `help-${id}-${p.step}` : `result-${id}-${(item?.options ?? []).indexOf(p.option)}`,
        }
      }
      case 'action': {
        const { action: a, hotkey } = k
        const p = a.press
        const presentation = { emphasis: a.emphasis, isOut: a.isOut, ...iconFields(a.icon) }
        if (p.action === 'type')
          return {
            label: a.label,
            kind: 'view',
            key: `typekey-${id}`,
            hotkey,
            ...presentation,
            onPress: () => void fx.startTyping(id),
          }
        if (p.action === 'discard')
          return {
            label: a.label,
            kind: a.kind,
            key: `discard-${id}`,
            hotkey,
            ...presentation,
            onPress: () => void fx.discardReply(id),
          }
        return {
          label: a.label,
          kind: a.kind,
          key: p.action === 'dismiss' && finding ? `drop-${id}` : `${p.action}-${id}`,
          hotkey,
          ...presentation,
          onPress: press => fx.runPress(p, press, a.kind),
        }
      }
    }
  }
  const { options, results, keys, more, answerRow, connector } = rowKeyPlan(r, isAllShown)

  const answerAction = ({ action: a, note, hotkey }: PlannedOption): KeyAction => ({
    label: a.label,
    kind: a.kind,
    emphasis: a.emphasis,
    isOut: a.isOut,
    ...(hotkey ? { hotkey } : {}),
    ...(note ? { note } : {}),
    ...(a.isPrimary ? { variant: 'primary' as const } : {}),
    key: `answer-${id}-${(item?.options ?? []).indexOf(a.press.option)}`,
    onPress: press => fx.runPress(a.press, press, a.kind),
  })

  return {
    options: options.map(answerAction),
    results: results.map(keyAction),
    keys: keys.map(keyAction),
    more: more.map(keyAction),
    answerRow,
    connector,
  }
}
