// Builds the single-file SEP-1865 Preact MCP App HTML document shared by Codex and Antigravity desktop hosts.
// Both builds compile codex/src/tab.tsx with TAB_HOST set to the target host and inline codex/src/tab-css/*.css
// and core/view/tones.ts into codex/src/tab.html.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export async function toneVars(root, esbuild) {
  const out = await esbuild.build({
    absWorkingDir: join(root, 'codex'),
    entryPoints: ['../core/view/tones.ts'],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
    logLevel: 'warning',
  })
  const tones = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
  const vars = (t, mode) =>
    [
      `--key: ${t.key};`,
      `--amber: ${t.needsYou};`,
      `--findings: ${t.findings};`,
      `--tasks: ${t.tasks};`,
      `--prs: ${t.prs};`,
      `--done: ${t.done};`,
      `--success: ${t.success};`,
      `--opportunity: ${t.opportunity};`,
      `--error: ${t.error};`,
      `--error-mark: ${t.errorMark};`,
      `--supporting-share: ${tones.SUPPORTING_TEXT_SHARE * 100}%;`,
      `--selected-share: ${tones.SELECTED_FILL_SHARE[mode] * 100}%;`,
      `--hover-share: ${tones.STATE_FILL_SHARE.hover[mode] * 100}%;`,
      `--held-share: ${tones.STATE_FILL_SHARE.held[mode] * 100}%;`,
      `--held-over-share: ${tones.STATE_FILL_SHARE.heldOver[mode] * 100}%;`,
      `--filled-hover-share: ${tones.FILLED_STATE_SHARE.hover * 100}%;`,
      `--filled-held-share: ${tones.FILLED_STATE_SHARE.held * 100}%;`,
    ].join(' ')

  return { light: vars(tones.LIGHT_TONES, 'light'), dark: vars(tones.DARK_TONES, 'dark') }
}

export function assembleTabHtml(root, script, tones) {
  const tabCss = join(root, 'codex', 'src', 'tab-css')
  const html = readFileSync(join(root, 'codex', 'src', 'tab.html'), 'utf8')
  const named = []
  const page = html.replace(/^( *)\/\*TAB_CSS:([\w-]+)\*\/$/gm, (_, indent, name) => {
    named.push(`${name}.css`)
    return readFileSync(join(tabCss, `${name}.css`), 'utf8')
      .trimEnd()
      .replace(/^(?=.)/gm, indent)
  })
  const unnamed = readdirSync(tabCss).filter(file => file.endsWith('.css') && !named.includes(file))
  if (unnamed.length > 0) throw new Error(`tab.html has no /*TAB_CSS:…*/ line for ${unnamed.join(', ')}.`)

  return page
    .replaceAll('/*TONES:light*/', () => tones.light)
    .replaceAll('/*TONES:dark*/', () => tones.dark)
    .replace('/*TAB_SCRIPT*/', () => script)
}

export async function buildTabScript({
  root,
  esbuild,
  host,
  version,
  serverBuild,
  isDemoButton = false,
  isDemoRecording = false,
}) {
  const moduleDirs = [join(root, 'codex', 'node_modules'), join(root, 'node_modules')].filter(dir =>
    existsSync(join(dir, 'preact')),
  )
  if (moduleDirs.length === 0)
    throw new Error('Missing preact in node_modules or codex/node_modules. Run: npm ci --ignore-scripts')
  const tab = await esbuild.build({
    absWorkingDir: join(root, 'codex'),
    nodePaths: moduleDirs,
    define: {
      TAB_HOST: JSON.stringify(host),
      SERVER_BUILD: JSON.stringify(serverBuild),
      VERSION: JSON.stringify(version),
      DEMO_BUTTON: JSON.stringify(isDemoButton),
      DEMO_RECORDING: JSON.stringify(isDemoRecording),
    },
    entryPoints: ['src/tab.tsx'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome120',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    write: false,
  })
  const script = tab.outputFiles[0].text
  // The script sits inside a <script> element, which the first "</script" in it would end.
  if (/<\/script/i.test(script))
    throw new Error('The tab script contains "</script", which would end its element early.')

  return script
}

export async function buildMcpTab(opts) {
  const [tones, script] = await Promise.all([toneVars(opts.root, opts.esbuild), buildTabScript(opts)])

  return assembleTabHtml(opts.root, script, tones)
}
