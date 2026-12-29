const L = 'core/view/layout.ts#',
  C = 'core/view/tones.ts#',
  S = 'core/view/springs.ts#',
  F = 'core/view/row-fade.ts#'
function colors(mode) {
  const prefix = mode.toUpperCase()
  return [
    { key: C + prefix + '_ORANGE', name: 'Needs you' },
    { key: C + prefix + '_TONES.tasks', name: 'Tasks' },
    { key: C + prefix + '_TONES.done', name: 'Just answered' },
    { key: C + prefix + '_TONES.findings', name: 'Finds' },
    { key: C + 'SELECTED_FILL_SHARE.' + mode, name: 'Open row fill', min: 0, max: 0.5, step: 0.01 },
    { key: C + 'SUPPORTING_TEXT_SHARE', name: 'Secondary text', min: 0.2, max: 1, step: 0.01 },
  ]
}
export function projectColors(mode) {
  const tone = C + mode.toUpperCase() + '_TONES.'
  return [
    ...colors(mode),
    { key: C + 'THEME_BACKGROUND.' + mode, name: 'Background' },
    { key: C + 'THEME_TEXT.' + mode, name: 'Text' },
    { key: C + 'MUTED_TEXT.' + mode, name: 'Muted text' },
    { key: tone + 'prs', name: 'Pull requests' },
    { key: tone + 'issue', name: 'Issues' },
    { key: tone + 'opportunity', name: 'Opportunities' },
    { key: tone + 'success', name: 'Success' },
    { key: tone + 'working', name: 'Working' },
    { key: tone + 'error', name: 'Error' },
    { key: tone + 'errorMark', name: 'Error mark' },
    { key: tone + 'key', name: 'Shortcut' },
  ]
}

export const GROUPS = [
  {
    id: 'space',
    name: 'Spacing',
    values: [
      { key: L + 'SPACE_UNIT', name: 'Base spacing', min: 1, max: 10, step: 1 },
      { key: L + 'ITEM_GAP_PT', name: 'Row gap', min: 0, max: 40, step: 1 },
      { key: L + 'SECTION_GAP_PT', name: 'Section gap', min: 0, max: 80, step: 2 },
      { key: L + 'EDGE_PT', name: 'Panel padding', min: 0, max: 48, step: 1 },
      { key: L + 'MARK_PT', name: 'Marker width', min: 12, max: 48, step: 1 },
      { key: L + 'BUTTON_PAD_X_PT', name: 'Button padding', min: 2, max: 32, step: 1 },
      { key: L + 'FILL_RADIUS_PT', name: 'Corner radius', min: 0, max: 24, step: 1 },
    ],
  },
  {
    id: 'color',
    name: 'Colors',
    modes: { dark: colors('dark'), light: colors('light') },
  },
  {
    id: 'motion',
    name: 'Motion',
    values: [
      { key: S + 'HEIGHT_SPRING.response', name: 'Spring response', min: 80, max: 1200, step: 20 },
      { key: S + 'HEIGHT_SPRING.damping', name: 'Damping', min: 0.3, max: 1.5, step: 0.05 },
      { key: F + 'ENTER_FADE_MS', name: 'Fade in', min: 0, max: 800, step: 10 },
      { key: F + 'LEAVE_FADE_MS', name: 'Fade out', min: 0, max: 800, step: 10 },
      { key: F + 'SLIDE_PX', name: 'Slide distance', min: 0, max: 40, step: 1 },
    ],
  },
]

export const primary = new Map(
  GROUPS.flatMap(group => group.values ?? Object.values(group.modes).flat()).map(c => [c.key, c]),
)

const colorLabels = new Map(['dark', 'light'].flatMap(mode => projectColors(mode).map(c => [c.key, c.name])))
const labels = {
  PATH_X: 'Connector X',
  COLUMN_X: 'Connector X',
  'PATH.depth': 'Connector depth',
  LEAD_CELLS: 'Detail indent',
  PR_SECTION_AT: 'PR indent',
  LINE_PT: 'Line height',
  DESKTOP_LINE_PT: 'Desktop line height',
  INSIDE_GAP_PT: 'Within a row',
  LIST_GAP_PT: 'List gap',
  CHILD_GAP_PT: 'Nested rows',
  HEAD_GAP_PT: 'Heading gap',
  LIST_MARGIN_PT: 'List margin',
  CONTROL_GAP_PT: 'Button gap',
  QUIET_BUTTON_GAP_PT: 'Text button gap',
  ROW_PAD_PT: 'Row padding',
  FILL_INSET_PT: 'Row inset',
  FILL_PAD_X_PT: 'Fill padding',
  TEXT_PILL_PAD_X_PT: 'Text button inset',
  CENTERED_MARK_LEFT_PT: 'Marker offset',
  'STATUS_INDENT_PT.mark': 'Status indent',
  BUTTON_BORDER_PT: 'Button border',
  'BETWEEN_STEPS.control': 'Next button',
  'BETWEEN_STEPS.item': 'Answer gap',
  'GROUP_STEPS.list': 'Group gap',
  'GROUP_STEPS.inside': 'Within a group',
  'BETWEEN_STEPS.child': 'Nested answers',
  SEGMENT_GAP_CELLS: 'Goal bar gap',
  SEGMENT_GAP: 'Segment gap',
  SEGMENT_H: 'Segment height',
  LIST_MARGIN_TO_TEXT: 'List text offset',
  SMALL_GAP: 'Small gap',
  TEXT: 'Text size',
  HEAD_TEXT: 'Heading size',
  MARK_W: 'Marker width',
  BUTTON_H: 'Button height',
  BUTTON_PAD_Y: 'Button inset Y',
  BUTTON_LABEL_X: 'Label offset',
  DESKTOP_LINK_GAP_CELLS: 'Link gap',
  DESKTOP_ARM_GAP: 'Tree arm gap',
  TERMINAL_SECTION_GAP: 'Section gap',
  SELECTED_GAP_PT: 'Selection gap',
  SETTLED_LINE_GAP: 'Result to button',
  DESKTOP_SEGMENT_GAP: 'Segment gap',
  'HEIGHT_SPRING.epsilon': 'Spring tolerance',
}

function unitFor(file, constant) {
  if (constant.endsWith('_MS') || constant.endsWith('.response')) return 'ms'
  if (constant.endsWith('_PX') || constant.endsWith('.epsilon')) return 'px'
  if (
    constant.endsWith('_CELLS') ||
    [
      'PR_SECTION_AT',
      'SETTLED_LINE_GAP',
      'DESKTOP_SEGMENT_GAP',
      'DESKTOP_ARM_GAP',
      'DESKTOP_TREE_AT',
      'STATUS_STEP_CELLS.full',
    ].includes(constant)
  )
    return 'cells'
  if (constant.endsWith('_LINES') || ['TERMINAL_SECTION_GAP', 'DESKTOP_ROW_PAD'].includes(constant)) return 'lines'
  if (
    constant.endsWith('_PT') ||
    constant === 'SPACE_UNIT' ||
    constant === 'STATUS_INDENT_PT.mark' ||
    file === 'core/view/row-parts.ts'
  )
    return 'pt'
  if (file.startsWith('herdr/src/paint-') && !/SHARE|^GRID$|^PATH\.depth$/.test(constant)) return 'pt'
  return ''
}

export function unitLabel(unit, value) {
  return value === 1 && (unit === 'cells' || unit === 'lines') ? unit.slice(0, -1) : unit
}

function readableName(constant) {
  const words = constant
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_(PT|PX|MS|LINES|CELLS)$/, '')
    .replace(/[_.]/g, ' ')
    .toLowerCase()
  return words[0].toUpperCase() + words.slice(1)
}

export function describeSetting(key, source) {
  const [file, constant] = key.split('#')
  const control = primary.get(key)
  const shared = file === 'herdr/src/paint-theme.ts' ? constant + '_PT' : constant
  const name =
    control?.name ??
    colorLabels.get(key) ??
    labels[constant] ??
    primary.get(L + shared)?.name ??
    labels[shared] ??
    readableName(constant)
  const unit = source?.kind === 'color' ? '' : unitFor(file, constant)
  const mode = /^DARK_|\.dark$/.test(constant) ? 'dark' : /^LIGHT_|\.light$/.test(constant) ? 'light' : null
  const wholeCells = ['LEAD_CELLS', 'PR_SECTION_AT', 'SEGMENT_GAP_CELLS'].includes(constant)
  return { key, file, constant, name, unit, mode, step: wholeCells ? 1 : control?.step, ...source }
}
