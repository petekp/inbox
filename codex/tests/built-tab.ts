import { Window } from 'happy-dom'
import type { LastAction, Ledger } from '../../types'
import { updateState } from '../src/state'
import { makeServer } from '../src/server'
import TAB_HTML from '../src/tab.html'
import { fakeRunner, tempDir } from './helpers'
import { pendingCheck } from './pending'
import { task } from './row-actions-fixtures'

export async function builtTab(
  items: Ledger['items'],
  lastActions: Record<string, LastAction>,
  { isPressHeld = false } = {},
) {
  const dir = tempDir()
  const { ledger } = task()
  await updateState(dir, 'renderer', state => ({
    ...state,
    ledger: { ...ledger, items },
    lastActions,
    heard: { ...state.heard, startAt: 1 },
    presence: { ...state.presence, turnsStarted: 1, turnsApplied: 1 },
  }))
  return reopenTab(dir, isPressHeld)
}

export async function reopenTab(dir: string, isPressHeld = false) {
  const runner = fakeRunner(() => ({ code: 1, stdout: '', stderr: 'No external commands in this test' }))
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: Date.now,
    exec: runner.exec,
    tabHtml: TAB_HTML,
    fallbackCli: async () => '/codex',
    build: SERVER_BUILD,
  })
  const page = await handle({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'ui://inbox/view' } })
  const resource = page!.result as { contents: { text: string }[] }
  const host = new Window({
    url: 'https://inbox.test/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      device: { prefersReducedMotion: 'reduce' },
    },
  })
  const heldPresses: { action: string | undefined; answer: () => void }[] = []
  let answeredPresses = 0
  let savedDrafts = 0
  let holdDraftAnswers = false
  let rejectDraft = false
  let answeredViews = 0
  host.parent.postMessage = message => {
    const request = message as Parameters<typeof handle>[0]
    if (typeof request.id !== 'number') return
    const params = request.params as { name?: string; arguments?: { press?: { action?: string } } } | undefined
    const name = params?.name
    const isPress = name === 'inbox_press'
    if (name === 'inbox_save_draft' && rejectDraft) {
      rejectDraft = false
      const data = { jsonrpc: '2.0', id: request.id, error: { message: 'Save interrupted' } }
      queueMicrotask(() => host.dispatchEvent(new host.MessageEvent('message', { data })))
      return
    }
    const answer = () => {
      const response =
        request.method === 'ui/initialize'
          ? Promise.resolve({ jsonrpc: '2.0', id: request.id, result: {} })
          : handle({ ...request, params: { ...request.params, _meta: { thread_id: 'renderer' } } })
      void response.then(data =>
        queueMicrotask(() => {
          if (name === 'inbox_save_draft') {
            const result = data?.result as { structuredContent?: { saved?: boolean } } | undefined
            if (result?.structuredContent?.saved) savedDrafts++
            if (holdDraftAnswers) return
          }
          host.dispatchEvent(new host.MessageEvent('message', { data }))
          if (isPress) answeredPresses++
          if (name === 'inbox_view') answeredViews++
        }),
      )
    }
    if (isPressHeld && isPress) heldPresses.push({ action: params?.arguments?.press?.action, answer })
    else answer()
  }
  const document = host.document
  const rowWith = (text: string) => [...document.querySelectorAll('.row')].find(r => r.textContent?.includes(text))
  const close = async () => {
    await host.happyDOM.close()
    await handle.settled()
  }
  const until = async (isDrawn: () => boolean) => {
    const isPending = pendingCheck(isDrawn)
    try {
      while (isPending()) await new Promise<void>(resolve => setTimeout(resolve, 25))
    } catch (error) {
      await close()
      throw error
    }
  }
  document.write(resource.contents[0]!.text)
  const asksTab = () => document.querySelector('.tab[title="Asks"]') as { click(): void } | null
  await until(() => asksTab() !== null)
  asksTab()?.click()

  return {
    dir,
    document,
    rowWith,
    until,
    heldPresses: () => heldPresses.length,
    heldActions: () => heldPresses.map(held => held.action),
    answeredPresses: () => answeredPresses,
    releasePresses: () => heldPresses.splice(0).forEach(held => held.answer()),
    releaseNewestPress: () => heldPresses.pop()?.answer(),
    answeredViews: () => answeredViews,
    savedDrafts: () => savedDrafts,
    rejectNextDraft: () => {
      rejectDraft = true
    },
    holdDraftAnswers: () => {
      holdDraftAnswers = true
    },
    close,
  }
}
