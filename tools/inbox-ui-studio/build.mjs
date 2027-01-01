import { gpuPlugin, gpuStyle, licenses } from './munari.mjs'
import { join, relative } from 'node:path'
import { checkout, revision } from './revision.mjs'
import { readSettings, substitute } from './settings.mjs'

const app = import.meta.dir
const root = process.env.STUDIO_SOURCE ?? checkout
const ref = process.env.STUDIO_NEXT_COMMIT
const clients = {
  name: 'inbox-sources',
  setup(builder) {
    builder.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/(core|hooks|codex|herdr|omp)\// }, args => {
      if (!args.importer.startsWith(app + '/')) return
      return { path: Bun.resolveSync('./' + args.path.slice(9), root) }
    })
  },
}
const read = path => Bun.file(join(app, path)).text()
const inline = text => text.replace(/<\/script/gi, () => '<\\/script').replace(/<!--/g, () => '<\\!--')
const base = revision(root, undefined, ref)
const { sources, reach, files } = await readSettings(root)
const version = (await Bun.file(join(root, '.claude-plugin/plugin.json')).json()).version
const css = {}
const tabStyles = join(root, 'codex/src/tab-css')
for (const file of new Bun.Glob('*.css').scanSync(tabStyles)) {
  css[file.slice(0, -4)] = await Bun.file(join(tabStyles, file)).text()
}
const aliases = {
  herdr: { 'gpui-kit': 'gpui-dom.js', 'gpui-base': 'gpui-dom.js', herdr: 'herdr-app.js' },
  pane: { 'claude-code': 'claude-code.js' },
  omp: {},
  codex: {},
  codexcss: {},
  layout: {},
}
async function compile(entry, options) {
  const result = await Bun.build({ entrypoints: [join(app, entry)], target: 'browser', ...options })
  if (!result.success) throw new AggregateError(result.logs, 'Failed to build ' + entry)
  return result.outputs[0].text()
}

function paneClients() {
  const folder = join(root, 'hooks/pane')
  const clients = [...new Bun.Glob('*-client.tsx').scanSync(folder)].sort()
  const contents = clients
    .map(file => `export { default as ${JSON.stringify('./' + file)} } from ${JSON.stringify(join(folder, file))}`)
    .join('\n')
  return { contents, loader: 'js' }
}

async function preview(name) {
  const isPane = name === 'pane'
  const options =
    name === 'codex'
      ? {
          jsx: { runtime: 'automatic', importSource: 'preact' },
          define: {
            TAB_HOST: '"codex"',
            SERVER_BUILD: '"x"',
            VERSION: JSON.stringify(version),
            DEMO_BUTTON: 'false',
            DEMO_RECORDING: 'true',
          },
        }
      : isPane
        ? { jsx: { runtime: 'classic', factory: 'h', fragment: 'Fragment' } }
        : {}
  const contents = await compile('preview/look-' + name + '.ts', {
    ...options,
    format: 'iife',
    loader: { '.html': 'text', '.css': 'text' },
    plugins: [
      clients,
      {
        name: 'preview',
        setup(builder) {
          if (isPane) {
            const filter = /^pane-clients$/
            builder.onResolve({ filter }, () => ({ path: 'pane-clients', namespace: 'inbox' }))
            builder.onLoad({ filter, namespace: 'inbox' }, paneClients)
          }
          for (const [module, file] of Object.entries(aliases[name])) {
            builder.onResolve({ filter: new RegExp('^' + module + '$') }, () => ({ path: join(app, 'preview', file) }))
          }
          builder.onLoad({ filter: /\.tsx?$/ }, async ({ path }) => {
            const file = files.get(relative(root, path))
            const jsx = isPane && path.endsWith('.tsx')
            if (!file && !jsx) return
            const head = jsx ? "import {h, Fragment} from 'claude-code';" : ''
            const source = file
              ? substitute(file, ({ key, text }) => '__tune(' + JSON.stringify(key) + ',(' + text + '))')
              : await Bun.file(path).text()
            return { contents: head + source, loader: path.endsWith('x') ? 'tsx' : 'ts' }
          })
        },
      },
    ],
  })
  const host =
    name === 'codex'
      ? 'const parent = __host.parent, performance = __host.perf, requestAnimationFrame = f => __host.raf(f), cancelAnimationFrame = t => t?.cancel?.();'
      : name === 'codexcss'
        ? 'const __css = ' + JSON.stringify(css) + ';'
        : ''
  const setup =
    '(globalThis.LOOKS ??= {})["' +
    name +
    '"] = function (__tune, __host, __clock, window, Date, setTimeout, clearTimeout) {\nconst process = { env: {}, platform: "darwin" }; __host.version=' +
    JSON.stringify(version) +
    ';\n'
  return '<script>' + inline(setup + host + contents + '\n};') + '</script>'
}

const stills = {}
for (const name of ['Asks', 'Finds', 'Status', 'PRs']) {
  const png = await Bun.file(join(app, 'stills', 'exact-' + name + '.png')).arrayBuffer()
  stills[name.toLowerCase()] = 'data:image/png;base64,' + Buffer.from(png).toString('base64')
}
const fonts = join(app, '../videos/public/fonts')
const font = await Bun.file(join(fonts, 'Geist.woff2')).arrayBuffer()
const styles = (await read('preview/apps.css')).replace(
  'FONT',
  'data:font/woff2;base64,' + Buffer.from(font).toString('base64'),
)
const looks = []
for (const name of Object.keys(aliases)) looks.push(await preview(name))
const data = JSON.stringify({ sources, reach, base, stills }).replaceAll('<', '\\u003c')
const script = await compile('src/page.js', {
  format: 'esm',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [clients, gpuPlugin],
})
const sheet = (
  await Promise.all(['studio', 'inspector', 'compare', 'scene'].map(name => read('src/' + name + '.css')))
).join('\n')
const comparisons = await read('src/compare.html')
const html = (await read('src/page.html'))
  .replace('/*CSS*/', () => sheet + styles + gpuStyle)
  .replace('<!--COMPARISON-->', () => comparisons)
  .replace('/*DATA*/', () => data)
  .replace('<!--LOOKS-->', () => looks.join('\n'))
  .replace('/*PAGE*/', () => inline(script))
const fontLicense = await Bun.file(join(fonts, 'OFL.txt')).text()
const notices = [licenses, fontLicense].join('\n').replaceAll('-->', '-- >')
const out = process.env.STUDIO_OUTPUT ?? join(app, 'dist/index.html')
if (revision(root, undefined, ref) !== base) throw Error('Sources changed during the build. Build Studio again.')
await Bun.write(out, html + '\n<!-- ' + notices + ' -->')
if (!process.env.STUDIO_OUTPUT) console.log('Open file://' + out)
