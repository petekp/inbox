import { join, resolve } from 'node:path'

const local = process.env.MUNARI_DIR
const repo = local ? resolve(local) : import.meta.dir
const root = local ? join(repo, 'packages/react/dist') : join(repo, 'node_modules/@petepetrash/munari')
const info = Bun.file(join(root, 'package.json'))
if (!(await info.exists())) {
  throw new Error(
    local ? 'Build the checkout at MUNARI_DIR first.' : 'Run npm ci --prefix tools/inbox-ui-studio first.',
  )
}
const manifest = await info.json()
export const gpuPlugin = {
  name: 'munari',
  setup(builder) {
    builder.onResolve({ filter: /^@petepetrash\/munari\/(gpu|snapdom)$/ }, args => {
      const entry = manifest.exports['./' + args.path.split('/').pop()]
      return { path: join(root, entry.default) }
    })
    builder.onResolve({ filter: /^(react|react-dom|@zumer\/snapdom)(\/.*)?$/ }, args => ({
      path: Bun.resolveSync(args.path, repo),
    }))
  },
}
export const gpuStyle = await Bun.file(join(root, 'style.css')).text()
const notices = [
  root,
  ...['react', 'react-dom', 'scheduler', '@zumer/snapdom'].map(name => join(repo, 'node_modules', name)),
]
export const licenses = (
  await Promise.all(
    notices.map(async path => {
      const meta = await Bun.file(join(path, 'package.json')).json()
      return meta.name + ' ' + meta.version + '\n' + (await Bun.file(join(path, 'LICENSE')).text())
    }),
  )
).join('\n')
