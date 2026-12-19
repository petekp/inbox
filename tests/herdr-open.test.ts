import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../core/domain/gh'
import type { Run } from '../core/domain/gh'
import { herdrTarget } from '../core/remote/herdr'
import { herdrPanelOpener } from '../core/remote/herdr-open'

const TARGET = herdrTarget({ HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' }) as Extract<
  ReturnType<typeof herdrTarget>,
  { kind: 'terminal' }
>
const LOCAL = '/home/person/.local/bin/herdr-app'

const LS = JSON.stringify({
  spaces: [
    { machine: 'mini', tabs: [{ terminals: [{ terminal: 't1', pane: 'p-remote' }] }] },
    {
      machine: null,
      tabs: [{ terminals: [{ terminal: 't2', pane: 'p2' }] }, { terminals: [{ terminal: 't1', pane: 'p1' }] }],
    },
  ],
})

type Answer = { code: number; stdout?: string; stderr?: string }

function herdrApp(answers: Record<string, Answer>) {
  const ran: string[][] = []
  const run: Run = async argv => {
    ran.push(argv)
    const answer = answers[argv.slice(0, 3).join(' ')] ?? answers[argv.slice(0, 2).join(' ')] ?? { code: 0 }

    return { code: answer.code, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '' }
  }

  return { run, ran, answers, isFile: async (path: string) => path === '/app/mods/inbox/main.js' }
}

describe('herdrPanelOpener', () => {
  test("splits the terminal's own pane to the right with the inbox mod, focuses that panel next, and opens it again once it is closed", async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9","terminal":null}' },
    })
    const open = herdrPanelOpener()

    expect(await open(app, TARGET)).toEqual({
      isShown: true,
      mayBeShown: true,
      text: 'Opened the inbox in Herdr, to the right of this terminal.',
    })
    expect(app.ran.at(-2)).toEqual([
      'herdr-app',
      'do',
      'pane.split',
      '{"direction":"right","pane":"p1","mod":"inbox","props":{"beside":"t1"}}',
    ])
    expect(app.ran.at(-1)).toEqual(['hc', 'label', 't1', 'inbox.panel=p9'])

    expect(await open(app, TARGET)).toEqual({
      isShown: true,
      mayBeShown: true,
      text: 'The inbox is already open in Herdr. Focused it.',
    })
    expect(app.ran.at(-1)).toEqual(['herdr-app', 'do', 'pane.focus', '{"pane":"p9"}'])

    app.answers['herdr-app do pane.focus'] = { code: 1, stdout: '{"error":"no such pane"}' }
    app.answers['herdr-app do pane.split'] = { code: 0, stdout: '{"pane":"p10"}' }
    expect((await open(app, TARGET)).text).toBe('Opened the inbox in Herdr, to the right of this terminal.')
    expect(app.ran.slice(-3).map(argv => argv.slice(1).join(' '))).toEqual([
      'label t1 inbox.panel=',
      'do pane.split {"direction":"right","pane":"p1","mod":"inbox","props":{"beside":"t1"}}',
      'label t1 inbox.panel=p10',
    ])
  })

  test('an open the person did not ask for gives the keys back to the pane that had them, before it labels the panel, only when the panel took them', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app status': { code: 0, stdout: '{"focused_pane":"p2"}' },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9"}' },
    })
    let focusedAfterSplit = '{"focused_pane":"p9"}'
    const run: Run = (argv, opts) => {
      if (argv[2] === 'pane.split') app.answers['herdr-app status'] = { code: 0, stdout: focusedAfterSplit }
      if (argv[1] === 'ls') app.answers['herdr-app status'] = { code: 0, stdout: '{"focused_pane":"p2"}' }
      return app.run(argv, opts)
    }
    const open = () => herdrPanelOpener({ hasOwnInbox: false })({ ...app, run }, TARGET, false)

    expect((await open()).isShown).toBe(true)
    expect(app.ran.slice(-4).map(argv => argv.slice(1).join(' '))).toEqual([
      'do pane.split {"direction":"right","pane":"p1","mod":"inbox","props":{"beside":"t1"}}',
      'status',
      'do pane.focus {"pane":"p2"}',
      'label t1 inbox.panel=p9',
    ])

    app.answers['hc get t1'] = { code: 0, stdout: '{"labels":{}}' }
    focusedAfterSplit = '{"focused_pane":"p1"}'
    await open()
    expect(app.ran.at(-1)?.slice(1).join(' ')).toBe('label t1 inbox.panel=p9')

    app.answers['herdr-app do pane.split'] = { code: TIMED_OUT_CODE }
    focusedAfterSplit = '{"focused_pane":"p11"}'
    expect((await open()).mayBeShown).toBe(true)
    expect(app.ran.at(-1)?.slice(1).join(' ')).toBe('do pane.focus {"pane":"p2"}')
  })

  test('with no focused pane read before the split, the keys go back to the terminal only when the panel took them', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app status': { code: 1, stderr: 'no window' },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9"}' },
    })
    const run: Run = (argv, opts) => {
      if (argv[2] === 'pane.split') app.answers['herdr-app status'] = { code: 0, stdout: '{"focused_pane":"p9"}' }
      return app.run(argv, opts)
    }

    await herdrPanelOpener({ hasOwnInbox: false })({ ...app, run }, TARGET, false)
    expect(app.ran.slice(-3).map(argv => argv.slice(1).join(' '))).toEqual([
      'status',
      'do pane.focus {"pane":"p1"}',
      'label t1 inbox.panel=p9',
    ])

    app.answers['herdr-app status'] = { code: 1 }
    await herdrPanelOpener({ hasOwnInbox: false })(app, TARGET, false)
    expect(app.ran.filter(argv => argv[2] === 'pane.focus')).toHaveLength(1)
  })

  test('an open the person did not ask for checks a known panel without focusing it, and splits only once it is gone', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'hc get t1': { code: 0, stdout: JSON.stringify({ labels: { 'inbox.panel': 'p7' } }) },
      'herdr-app do pane.resize': { code: 1, stdout: '{"error":"that pane isn\'t on screen"}' },
    })
    const open = herdrPanelOpener({ hasOwnInbox: false })

    expect(await open(app, TARGET, false)).toEqual({
      isShown: true,
      mayBeShown: true,
      text: 'The inbox is already open in Herdr, to the right of this terminal.',
    })
    expect(app.ran.at(-1)?.slice(1).join(' ')).toBe('do pane.resize {"pane":"p7","direction":"right","px":0}')

    app.answers['herdr-app do pane.resize'] = { code: 1, stdout: '{"error":"no pane \\"p7\\""}' }
    app.answers['herdr-app do pane.split'] = { code: 0, stdout: '{"pane":"p9"}' }
    expect((await open(app, TARGET, false)).isShown).toBe(true)
    expect(app.ran.some(argv => argv[2] === 'pane.focus' && argv[3] === '{"pane":"p7"}')).toBe(false)
    expect(app.ran.at(-1)?.slice(1).join(' ')).toBe('label t1 inbox.panel=p9')
  })

  test("an open the person did not ask for splits nothing when another terminal of the tab has a panel, and the person's own open still does", async () => {
    const app = herdrApp({
      'herdr-app ls': {
        code: 0,
        stdout: JSON.stringify({
          spaces: [
            {
              tabs: [
                {
                  terminals: [
                    { terminal: 't3', pane: 'p3' },
                    { terminal: 't1', pane: 'p1' },
                  ],
                },
              ],
            },
          ],
        }),
      },
      'hc get t1': { code: 0, stdout: '{"labels":{}}' },
      'hc get t3': { code: 0, stdout: JSON.stringify({ labels: { 'inbox.panel': 'p5' } }) },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9"}' },
    })

    expect((await herdrPanelOpener({ hasOwnInbox: false })(app, TARGET, false)).isShown).toBe(true)
    expect(app.ran.some(argv => argv[2] === 'pane.split')).toBe(false)

    expect((await herdrPanelOpener({ hasOwnInbox: false })(app, TARGET)).text).toBe(
      'Opened the inbox in Herdr, to the right of this terminal.',
    )
  })

  test("the person's open made while an unasked one runs waits for it, then focuses the panel it opened", async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app status': { code: 0, stdout: '{"focused_pane":"p2"}' },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9"}' },
    })
    const open = herdrPanelOpener({ hasOwnInbox: false })

    const [unasked, asked] = await Promise.all([open(app, TARGET, false), open(app, TARGET)])
    expect([unasked.text, asked.text]).toEqual([
      'Opened the inbox in Herdr, to the right of this terminal.',
      'The inbox is already open in Herdr. Focused it.',
    ])
    expect(app.ran.at(-1)).toEqual(['herdr-app', 'do', 'pane.focus', '{"pane":"p9"}'])
  })

  test('a host with no inbox of its own says why the panel did not open, and never says it opened one here', async () => {
    const app = herdrApp({ 'herdr-app ls': { code: 0, stdout: '{"spaces":[]}' } })

    expect(await herdrPanelOpener({ hasOwnInbox: false })(app, TARGET)).toEqual({
      isShown: false,
      mayBeShown: false,
      text: "Couldn't open the inbox: herdr-app ls lists no pane for terminal t1.",
    })
  })

  test('a fresh opener focuses the panel the terminal label names, and a focus that fails for another reason leaves that panel and splits nothing', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'hc get t1': { code: 0, stdout: JSON.stringify({ labels: { 'inbox.panel': 'p7', 'herdr.tab': 'tb1' } }) },
    })

    expect(await herdrPanelOpener()(app, TARGET)).toEqual({
      isShown: true,
      mayBeShown: true,
      text: 'The inbox is already open in Herdr. Focused it.',
    })
    expect(app.ran.at(-1)).toEqual(['herdr-app', 'do', 'pane.focus', '{"pane":"p7"}'])

    app.answers['herdr-app do pane.focus'] = { code: 1, stdout: '{"error":"pane is not focusable"}' }
    expect(await herdrPanelOpener()(app, TARGET)).toEqual({
      isShown: true,
      mayBeShown: true,
      text: 'The inbox is already open in Herdr, to the right of this terminal.',
    })
    expect(app.ran.some(argv => argv[2] === 'pane.split')).toBe(false)
  })

  test('two opens at once split one panel and both report it', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9"}' },
    })
    const open = herdrPanelOpener()

    expect((await Promise.all([open(app, TARGET), open(app, TARGET)])).map(o => o.text)).toEqual([
      'Opened the inbox in Herdr, to the right of this terminal.',
      'Opened the inbox in Herdr, to the right of this terminal.',
    ])
    expect(app.ran.filter(argv => argv[2] === 'pane.split')).toHaveLength(1)
  })

  test('a Herdr that refuses the beside prop gets the split again without props, and the panel opens', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app do pane.split': { code: 0, stdout: '{"pane":"p9"}' },
    })
    const refusesProps: Run = async (argv, options) => {
      const isSplitWithProps = argv[2] === 'pane.split' && argv[3]?.includes('"props"') === true
      if (!isSplitWithProps) return app.run(argv, options)
      app.ran.push(argv)
      return { code: 1, stdout: '{"error":"pane.split: unknown argument(s): props"}', stderr: '' }
    }

    expect((await herdrPanelOpener()({ ...app, run: refusesProps }, TARGET)).text).toBe(
      'Opened the inbox in Herdr, to the right of this terminal.',
    )
    expect(app.ran.filter(argv => argv[2] === 'pane.split').map(argv => argv[3])).toEqual([
      '{"direction":"right","pane":"p1","mod":"inbox","props":{"beside":"t1"}}',
      '{"direction":"right","pane":"p1","mod":"inbox"}',
    ])
    expect(app.ran.at(-1)).toEqual(['hc', 'label', 't1', 'inbox.panel=p9'])

    app.answers['herdr-app do pane.split'] = { code: 1, stdout: '{"error":"no such pane p1"}' }
    app.ran.length = 0
    expect((await herdrPanelOpener()({ ...app, run: refusesProps }, TARGET)).text).toBe(
      'Opened the inbox here, since Herdr did not split the pane: pane.split: unknown argument(s): props.',
    )
    expect(app.ran.filter(argv => argv[2] === 'pane.split')).toHaveLength(2)
  })

  test('a split Herdr refuses for any other reason runs once', async () => {
    const app = herdrApp({
      'herdr-app ls': { code: 0, stdout: LS },
      'herdr-app do pane.split': { code: 1, stdout: '{"error":"pane.split: unknown argument(s): bogus"}' },
    })

    expect((await herdrPanelOpener()(app, TARGET)).text).toBe(
      'Opened the inbox here, since Herdr did not split the pane: pane.split: unknown argument(s): bogus.',
    )
    expect(app.ran.filter(argv => argv[2] === 'pane.split')).toHaveLength(1)
  })

  test('a split that names no pane or does not answer may have opened one, and says so in one line', async () => {
    const textOf = async (split: Answer) =>
      (
        await herdrPanelOpener()(
          herdrApp({ 'herdr-app ls': { code: 0, stdout: LS }, 'herdr-app do pane.split': split }),
          TARGET,
        )
      ).text

    expect(await textOf({ code: 0, stdout: '{}' })).toBe(
      "Opened the inbox here. Herdr's split may also have opened it to the right of this terminal, but it named no new pane.",
    )
    expect(await textOf({ code: TIMED_OUT_CODE })).toBe(
      "Opened the inbox here. Herdr's split may also have opened it to the right of this terminal, but it did not answer within 5 s.",
    )
    expect(await textOf({ code: 2, stderr: 'error: bad argument\n  at line 1\n  at line 2' })).toBe(
      'Opened the inbox here, since Herdr did not split the pane: error: bad argument.',
    )
  })

  test('each reason the panel cannot open is named, and herdr-app on PATH gives way to the one in ~/.local/bin', async () => {
    const textOf = async (app: ReturnType<typeof herdrApp>, target = TARGET) => {
      const opened = await herdrPanelOpener()(app, target)
      return opened.isShown ? 'shown' : opened.text
    }

    expect(await textOf(herdrApp({}), { ...TARGET, appHome: '/elsewhere' })).toBe(
      'Opened the inbox here, since the Herdr app has no inbox mod in /elsewhere/mods.',
    )
    expect(
      await textOf(
        herdrApp({ 'herdr-app ls': { code: UNSTARTABLE_CODE }, [`${LOCAL} ls`]: { code: UNSTARTABLE_CODE } }),
      ),
    ).toBe(`Opened the inbox here, since no herdr-app started. Tried herdr-app, then ${LOCAL}.`)
    const local = herdrApp({
      'herdr-app ls': { code: UNSTARTABLE_CODE },
      [`${LOCAL} ls`]: { code: 0, stdout: LS },
      [`${LOCAL} do pane.split`]: { code: 0, stdout: '{"pane":"p9"}' },
    })
    expect(await textOf(local)).toBe('shown')
    expect(local.ran.find(argv => argv[2] === 'pane.split')?.[0]).toBe(LOCAL)
    expect(await textOf(herdrApp({ 'herdr-app ls': { code: 0, stdout: LS } }), { ...TARGET, terminal: 't3' })).toBe(
      'Opened the inbox here, since herdr-app ls lists no pane for terminal t3.',
    )
    expect(
      await textOf(
        herdrApp({
          'herdr-app ls': { code: 0, stdout: LS },
          'herdr-app do pane.split': { code: 1, stdout: '{"error":"unknown mod inbox"}' },
        }),
      ),
    ).toBe('Opened the inbox here, since Herdr did not split the pane: unknown mod inbox.')
  })
})
