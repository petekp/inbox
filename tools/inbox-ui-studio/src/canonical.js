import { demoSession } from '../../../core/view/demo'
import { sessionView } from '../../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../../core/view/timing'
import { BASE } from '../preview/cell.js'
import { el } from './workspace.js'

export const projectionKeys = [
  'SPACE_UNIT',
  'ITEM_GAP_PT',
  'SECTION_GAP_PT',
  'EDGE_PT',
  'MARK_PT',
  'BUTTON_PAD_X_PT',
  'FILL_RADIUS_PT',
  'FILL_INSET_PT',
  'FILL_PAD_X_PT',
  'ROW_PAD_PT',
  'LIST_GAP_PT',
  'HEAD_GAP_PT',
  'CONTROL_GAP_PT',
  'CHILD_GAP_PT',
  'LIST_MARGIN_PT',
].map(k => 'core/view/layout.ts#' + k)

export function sharedStyle(values) {
  const host = {}
  globalThis.LOOKS.layout((key, fallback) => values[key] ?? fallback, host)
  return host
}

export const sharedLayout = values => sharedStyle(values).layout

export function applySpacing(surface, layout) {
  surface.style.setProperty('--LINE_PT', layout.LINE_PT + 'px')
  for (const key of projectionKeys) {
    const name = key.split('#')[1]
    surface.style.setProperty('--' + name, layout[name] + 'px')
  }
}

export function canonical(tab, theme, { layout, tones }) {
  const palette = theme === 'light' ? tones.LIGHT_TONES : tones.DARK_TONES
  const color = k => palette[k]
  const view = sessionView(demoSession(BASE, 'Claude'), BASE, SETTLED_MS, { ...NO_HOLDS, shownSince: BASE })
  const surface = el('div', { className: 'canonical ' + theme })
  applySpacing(surface, layout)
  const text = tones.THEME_TEXT[theme]
  const background = tones.THEME_BACKGROUND[theme]
  surface.style.setProperty('--foreground', text)
  surface.style.setProperty('--ground', background)
  surface.style.setProperty('--muted', tones.MUTED_TEXT[theme])
  surface.style.setProperty('--secondary', tones.SUPPORTING_TEXT[theme])
  surface.style.setProperty('--selection', tones.fadedOver(text, background, tones.SELECTED_FILL_SHARE[theme]))
  const nav = el('div', { className: 'canon-tabs' })
  for (const [id, label, count, tone] of [
    ['overview', 'Status'],
    ['needsYou', 'Asks', view.needsYou.count, 'needsYou'],
    ['findings', 'Finds', view.findings.count, 'findings'],
    ['prs', 'PRs', view.prs.count, 'prs'],
  ]) {
    const entry = el('span', { className: tab === id ? 'currentTab' : '' }, label)
    if (count) {
      const n = el('span', {}, ' ' + count)
      n.style.color = color(tone)
      entry.append(n)
    }
    nav.append(entry)
  }
  surface.append(nav)
  function group(title, rows) {
    const list = el(
      'section',
      {},
      el('h3', {}, title, ' ', el('small', {}, String(rows.filter(r => !r.settled).length))),
    )
    rows.forEach((row, i) => {
      const mark = el('span', { className: 'canon-mark' }, row.mark)
      mark.style.color = row.color
      const body = el('div', { className: 'canon-body' }, el('strong', {}, row.title))
      if (row.detail) body.append(el('p', {}, row.detail))
      if (row.open) {
        if (row.context) body.append(el('p', {}, row.context))
        if (row.earlier)
          body.append(el('p', { className: 'muted' }, row.earlier.lead, row.earlier.answer, row.earlier.rest))
        const buttons = el('div', { className: 'canon-choices' })
        const follow = el('div', { className: 'canon-follow' })
        for (const item of row.actions ?? []) {
          if (item.isFolded) continue
          if (item.emphasis === 'quiet') {
            follow.append(el('span', {}, item.label))
            continue
          }
          const opt = row.options?.find(o => o.option === item.label)
          const action = el(
            'div',
            {},
            el(
              'span',
              { className: item.isPrimary ? 'pill preferred' : 'pill' },
              item.label + (row.rec === item.label ? ' (recommended)' : ''),
            ),
          )
          if (opt)
            action.append(el('p', {}, opt.description ?? '', opt.reason ? ' Recommended: ' + opt.reason + '.' : ''))
          buttons.append(action)
        }
        if (buttons.childElementCount) body.append(buttons)
        if (follow.childElementCount) body.append(follow)
      }
      const entry = el('div', { className: 'canon-row' + (row.open ? ' open' : '') }, mark, body)
      if (row.age) entry.append(el('small', {}, row.age))
      if (row.depth) entry.style.marginLeft = row.depth * 14 + 'px'
      list.append(entry)
    })
    surface.append(list)
  }
  function row(r, open = false) {
    if (r.state.is === 'settled')
      return { settled: true, title: r.title + '  ·  ' + r.state.label, mark: '✓', color: color('done') }
    const type = r.type === 'task' ? 'tasks' : (r.finding?.kind ?? (r.finding ? 'findings' : 'needsYou'))
    return {
      title: r.title,
      detail: r.holdsUpLine,
      age: r.at ? Math.floor((BASE - r.at) / 60000) + 'm' : '',
      mark: type === 'tasks' ? '□' : type === 'findings' ? '!' : '?',
      color: color(type),
      open,
      context: r.contextLine ?? r.detail,
      actions: r.actions,
      options: r.optionDescriptions,
      earlier: r.earlierLine,
      rec: r.item?.rec,
    }
  }
  if (tab === 'needsYou') {
    const current = view.needsYou.questions.find(q => q.state.is === 'open')
    group(
      'Questions',
      view.needsYou.questions.map(r => row(r, r === current)),
    )
    group(
      'Tasks',
      view.needsYou.tasks.map(r => row(r)),
    )
  } else if (tab === 'findings') {
    group(
      'Findings',
      view.findings.rows.map((r, i) => row(r, i === 0)),
    )
  } else if (tab === 'overview') {
    const { goal, rows } = view.statusPage
    if (goal)
      group('Goal', [
        { title: goal.text, mark: '◎', color: color('tasks'), detail: goal.now },
        ...goal.milestones.map(m => ({
          title: m.name,
          mark: m.mark,
          detail: m.text,
          color: color(m.tone ?? 'working'),
        })),
      ])
    group(
      'Work',
      rows.map(r => ({
        title: r.name ?? r.text,
        detail: r.name ? r.text : null,
        mark: r.mark ?? '',
        depth: r.depth,
        color: color(r.tone ?? 'tasks'),
      })),
    )
  } else {
    group(
      'PRs',
      view.prs.drawn.map(({ pr }) => ({
        title: '#' + pr.number + ' ' + pr.title,
        mark: '↗',
        color: color('prs'),
        detail: pr.isDraft ? 'Draft' : pr.state.toLowerCase(),
      })),
    )
  }
  return surface
}
