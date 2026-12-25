import { prNumberText } from '../../core/domain/forge'
import { settledMark, settledLabel } from '../../core/view/rows'
import { Sep } from './tab-parted'
import { SettledResultPart } from './tab-title-cut'
import { bannerOf } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { PrClosed } from './tab-groups'
import type { DrawnFold } from './tab-closed-steps'
import type { SettledState } from '../../core/view/rows'
import { prBlockActions } from '../../core/view/pr-tab'
import {
  RANK_AGAIN_ID,
  CLEAR_FINISHED_ID,
  PR_REFRESH_ID,
  ghNoticeOf,
  PR_GROUP_TITLES,
  PR_TONES,
  prMarkId,
  prRefreshFailedText,
  prSyncOf,
  shownReadiness,
  threadSentIn,
} from '../../core/view/pr-rows'
import { OTHER_PRS_TEXT, otherPrsStart } from '../../core/view/pr-order'
import type { PrOrderView } from '../../core/view/pr-order'
import type { PrAction } from '../../core/view/pr-press'
import type { PrView } from '../../types'
import type { TabView as View } from './core'
import { TAB_CONFIG } from './tab-config'
import { tabState, drawnRows } from './tab-state'
import { errorOf, pressRow } from './tab-ui'
import { isUndoing, outOn } from './tab-press'
import type { Key, Row } from './tab-state'
import { pendingLocal, pressesOf, prKey, pressTitle } from './tab-rows'
import { KeyButton, ResultMarkView, GroupTitle, UndoPlace, Banner, EmptyState } from './tab-parts'
import { prPressEffect } from '../../core/view/pr-press'
import type { PrRefreshView } from '../../core/view/pr-refresh'
import { ListRow } from './tab-list'
import { pressLine } from './tab-pr-lines'
import { ResultTint } from './tab-title-tint'
import type { PressLine } from './tab-pr-lines'
import { PR_CLEAR_MOTION, PR_GROUPS, prBlockMotion, prGroupMotion, prLineMotion } from './tab-pr-steps'
import type { DrawnPrBlock, DrawnPrs, PrGroup } from './tab-pr-steps'
import type { RowTrack } from '../../core/view/row-motion'

/** Clear merged and closed, on its line under Refresh PRs. */
export function prClearKeys(v: View): Key[] {
  return v.prs.clear.map(a => tabKey(CLEAR_FINISHED_ID, a))
}

/** The order's changed line's buttons: Rank again. */
export function prOrderKeys(v: View): Key[] {
  return (v.prs.order?.changed?.actions ?? []).map(a => tabKey(RANK_AGAIN_ID, a))
}

function tabKey(rowId: string, a: PrAction): Key {
  return {
    ...(a.hotkey ? { hotkey: a.hotkey } : {}),
    label: a.label,
    emphasis: a.emphasis,
    ...(a.isOut || outOn(rowId)?.action === a.press.action ? { isOut: true } : {}),
    run: by => pressRow(a.press, by, { pending: null, kind: a.kind }),
  }
}

function SettledPr({ pr, state }: { pr: PrView; state: SettledState }) {
  const id = prMarkId(pr.ref)
  const start = tabState.ui.undoSeen[id] ?? Date.now()
  const error = errorOf(id)

  return (
    <div class="row settled">
      <ResultMarkView mark={settledMark(state)} />
      <div class="content">
        <div class="settled-head">
          <div class="settled-line parted">
            <span class="part what">
              <span class="tone-prs">{prNumberText(pr.ref, pr.number)}</span> {pr.title}
            </span>
            <SettledResultPart text={settledLabel(state.label, state.delivery, state.reply)} />
            {error ? (
              <span class="part tone-error">
                <Sep />
                {error}
              </span>
            ) : null}
          </div>
          <UndoPlace
            label={state.undoLabel}
            start={start}
            isUndoing={isUndoing(id)}
            canUndo={state.canUndo}
            offersUndo={state.offersUndo}
            onUndo={by => pressRow({ action: 'pr-undo', ref: pr.ref }, by)}
          />
        </div>
      </div>
    </div>
  )
}

/** The order's title, the agent's reason under it, and the changed line with Rank again and its press status. */
function PrOrderLines({ v, order }: { v: View; order: PrOrderView }) {
  const keys = prOrderKeys(v)
  const last = order.changed ? pressLine(v, RANK_AGAIN_ID, order.changed.showsPress) : null

  return (
    <section class="pr-order">
      <div class="pr-order-title">{order.title}</div>
      {order.why ? <div class="muted">{order.why}</div> : null}
      {order.changed ? (
        <div class="pr-order-changed">
          {order.changed.text ? <span>{order.changed.text}</span> : null}
          {keys.length > 0 ? (
            <span class="pr-actions keys">
              {keys.map(k => (
                <KeyButton k={k} />
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
      {last ? <PrLine line={last} /> : null}
    </section>
  )
}

/** Refresh PRs, as `prRefreshView` lists it, with its press running the refresh. */
function refreshKeys(refresh: PrRefreshView): Key[] {
  return refresh.actions.map(a => ({
    ...tabKey(PR_REFRESH_ID, a),
    run: by => {
      const effect = prPressEffect(null, a.press)

      return pressRow(a.press, by, { pending: effect && pendingLocal(effect), kind: null })
    },
  }))
}

function PrRefreshStatus({ v, refresh }: { v: View; refresh: PrRefreshView }) {
  const last = pressLine(v, PR_REFRESH_ID, refresh.showsPress)

  return last ? <PrLine line={last} /> : null
}

/**
 * The line under the notices while a PR could not be read: which ones, with Refresh PRs at its right end, and its
 * press status. While a notice names the cause, the notice holds Refresh PRs instead (see `Prs`).
 */
function PrRefreshLine({ v, refresh }: { v: View; refresh: PrRefreshView }) {
  const keys = refreshKeys(refresh)

  return (
    <section class="pr-order">
      <div class="pr-order-changed pr-refresh-line">
        {refresh.text ? <span class="pr-refresh-text">{refresh.text}</span> : null}
        {keys.length > 0 ? (
          <span class="pr-actions keys">
            {keys.map(k => (
              <KeyButton k={k} />
            ))}
          </span>
        ) : null}
      </div>
      <PrRefreshStatus v={v} refresh={refresh} />
    </section>
  )
}

/**
 * A PR block in the form its track draws. A settling block draws its settled line over the body it last drew open,
 * inert, while its height shrinks over it. A block leaving after the view dropped it draws its last form. The body
 * stays the same element from open to settling, so the rows still moving in it finish their own moves.
 */
function PrEntry({ b, v, prs, now }: { b: DrawnPrBlock; v: View; prs: DrawnPrs; now: number }) {
  const id = prMarkId(b.pr.ref)
  const was = b.wasOpen
  const settled = b.state.is === 'settled' ? b.state : null
  const shown = was?.block ?? b
  const hasBody = !settled || was !== null
  const bodyClass = !was ? 'pr-body' : settled ? 'pr-body pr-was-open closing' : 'pr-body closing'

  return (
    <section class="pr-entry" data-id={id} data-motion={prBlockMotion(id)}>
      <div class="pr-entry-content">
        {settled ? <SettledPr key="settled" pr={b.pr} state={settled} /> : <PrHead key="head" v={v} {...shown} />}
        {hasBody ? (
          <div key="body" class={bodyClass} inert={was !== null}>
            <PrBody {...shown} v={v} prs={prs} now={now} tracks={was?.tracks} />
          </div>
        ) : null}
      </div>
    </section>
  )
}

function PrHead({ v, pr }: DrawnPrBlock & { v: View }) {
  const shown = shownReadiness(pr, prSyncOf(v.sync, pr.ref), threadSentIn(v.lastActions), TAB_CONFIG.agent)
  const tone = shown ? PR_TONES[shown.status] : null

  return (
    <div class="pr-head">
      <div class="parted">
        <span class="part">
          <span class="tone-prs num">{prNumberText(pr.ref, pr.number)}</span> {pr.title}
        </span>
        {shown ? (
          <span class={tone ? `part pr-verdict tone-${tone}` : 'part pr-verdict muted'}>
            <Sep />
            {shown.head}
          </span>
        ) : null}
        {(shown?.unlisted ?? []).map(r => (
          <span class="part pr-verdict muted">
            <Sep />
            {r}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * An open block's buttons, press line and groups. With `tracks`, the body a settling or leaving block still draws:
 * each row keeps the form it had, and no part takes a new move.
 */
function PrBody({
  v,
  pr,
  drawn,
  line,
  prs,
  now,
  tracks,
}: DrawnPrBlock & { v: View; prs: DrawnPrs; now: number; tracks?: Map<string, RowTrack> }) {
  const isSent = threadSentIn(v.lastActions)
  const id = prMarkId(pr.ref)
  const keys = prBlockActions(pr, isSent, v.prs.branchRef, pressesOf(v), prSyncOf(v.sync, pr.ref)).actions.map(a =>
    prKey(id, pr, a),
  )

  return (
    <>
      {pr.error ? <div class="pr-status tone-error">{prRefreshFailedText(pr.error)}</div> : null}
      <div class="pr-actions keys">
        {keys.map(k => (
          <KeyButton k={k} />
        ))}
      </div>
      {line ? (
        <div data-motion={tracks ? undefined : prLineMotion(id)}>
          <PrLine line={line} />
        </div>
      ) : null}
      <div class="pr-groups">
        {PR_GROUPS.map(group => (
          <PrRows
            key={group}
            motion={tracks ? undefined : prGroupMotion(id, group)}
            group={group}
            rows={drawn[group]}
            prs={prs}
            now={now}
            tracks={tracks}
          />
        ))}
      </div>
    </>
  )
}

function PrLine({ line }: { line: PressLine }) {
  return (
    <div class={line.tone === 'muted' ? 'pr-last muted' : 'pr-last'}>
      <span class={line.tone === 'muted' ? undefined : `tone-${line.tone}`}>
        <ResultTint id={line.id} f={line.result}>
          {line.text}
        </ResultTint>
      </span>
      {line.age ? <span class="age">{line.age}</span> : null}
    </div>
  )
}

/** A PR group's title and rows, the rows still leaving among them. The title counts only the rows the view lists. */
function PrRows({
  motion,
  group,
  rows,
  prs,
  now,
  tracks,
}: {
  motion: string | undefined
  group: PrGroup
  rows: Row[] | null
  prs: DrawnPrs
  now: number
  tracks: Map<string, RowTrack> | undefined
}) {
  if (!rows) return null
  const listed = rows.filter(r => prs.rows.includes(r))

  return (
    <div class="pr-group" data-motion={motion}>
      <GroupTitle title={PR_GROUP_TITLES[group]} count={listed.length} />
      <div class="list">
        {rows.map(row => (
          <div class="entry" key={row.id} data-motion={tracks ? undefined : row.id}>
            <ListRow
              row={row}
              track={tracks?.get(row.id) ?? drawnRows.get(row.id)!.track}
              now={now}
              onSelect={(isAll, by) => pressTitle(row.id, isAll, by)}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

export function Prs({ v, prs, fold, now }: { v: View; prs: DrawnPrs; fold: DrawnFold; now: number }) {
  const ghNotice = ghNoticeOf(v.prs.gh)
  const empty = emptyTab(v, {
    tab: 'prs',
    place: 'chat',
    drawn: prs.blocks.length + fold.total,
    isFetchingPrs: v.isFetchingPrs,
  })
  if (empty)
    return (
      <EmptyState empty={empty}>
        {empty.under?.is === 'pr-refresh' ? <PrRefreshLine v={v} refresh={empty.under.refresh} /> : null}
      </EmptyState>
    )

  const isRefreshInBanner = ghNotice !== null && v.prs.refresh !== null && v.prs.refresh.text === null
  const refresh = v.prs.refresh
  const othersRef = otherPrsStart(prs.blocks)?.pr.ref ?? null

  return (
    <main>
      {ghNotice ? (
        <div class="banner-place">
          <Banner
            banner={bannerOf(ghNotice.kind, ghNotice.text)}
            {...(isRefreshInBanner && refresh
              ? { keys: refreshKeys(refresh), under: <PrRefreshStatus v={v} refresh={refresh} /> }
              : {})}
          />
        </div>
      ) : null}
      {refresh && !isRefreshInBanner ? <PrRefreshLine v={v} refresh={refresh} /> : null}
      {prs.clear ? (
        <section class="pr-entry" data-motion={PR_CLEAR_MOTION}>
          <div class="pr-entry-content" inert={v.prs.clear.length === 0}>
            <div class="pr-actions keys">
              {prs.clear.map(a => (
                <KeyButton k={tabKey(CLEAR_FINISHED_ID, a)} />
              ))}
            </div>
          </div>
        </section>
      ) : null}
      {v.prs.order ? <PrOrderLines v={v} order={v.prs.order} /> : null}
      {prs.blocks.flatMap(b => [
        ...(b.pr.ref === othersRef
          ? [
              <section key="other-prs" class="other-prs">
                <div class="group-title unmarked muted">{OTHER_PRS_TEXT}</div>
              </section>,
            ]
          : []),
        <PrEntry key={prMarkId(b.pr.ref)} b={b} v={v} prs={prs} now={now} />,
      ])}
      {v.prs.olderText ? (
        <section class="older-prs">
          <div class="group-title unmarked muted">{v.prs.olderText}</div>
        </section>
      ) : null}
      <PrClosed v={v} prs={prs} fold={fold} now={now} />
    </main>
  )
}
