import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

import { API, isFunction, ts } from './ts.mjs'

/** Only `import type` and `export type` load nothing. Under `verbatimModuleSyntax`, TypeScript emits `import { type X } from 'm'` as `import {} from 'm'`, which still loads `m`. */
const isTypeOnlyClause = clause => clause.isTypeOnly

const isTypeOnlyExport = statement => statement.isTypeOnly

function importsOf(source) {
  const found = []
  const add = (node, dynamicFunction = null, isTypeOnly = false) => {
    if (node)
      found.push({
        from: ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null,
        node,
        dynamicFunction,
        isTypeOnly,
      })
  }
  const visit = (node, functionName = null) => {
    const enclosingFunction = isFunction(node)
      ? ts.isFunctionDeclaration(node) && node.parent === source && node.name?.text === 'load'
        ? 'topLevelLoad'
        : null
      : functionName
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, null, Boolean(node.importClause && isTypeOnlyClause(node.importClause)))
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, null, isTypeOnlyExport(node))
    } else if (ts.isImportTypeNode(node)) {
      add(node.argument.literal, null, true)
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression)
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      add(node.arguments[0], node.expression.kind === ts.SyntaxKind.ImportKeyword ? enclosingFunction : null)
    }
    node.forEachChild(child => visit(child, enclosingFunction))
  }
  visit(source)

  return found
}

/** Every file under `dir`, in any folder depth, as a path from `root`. */
export function filesUnder(root, dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = `${dir}/${entry.name}`
    return entry.isDirectory() ? filesUnder(root, path) : [path]
  })
}

const sourceFiles = (root, dir) => filesUnder(root, dir).filter(path => /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/.test(path))

export function localTarget(path) {
  if (existsSync(path) && statSync(path).isFile()) return realpathSync(path)
  const extension = path.match(/\.(?:[cm]?js|jsx)$/)?.[0]
  const base = extension ? path.slice(0, -extension.length) : path
  const candidates = extension
    ? [`${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.cts`, path]
    : [
        path,
        ...['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.mjs', '.cjs'].map(ext => `${path}${ext}`),
        join(path, 'index.ts'),
        join(path, 'index.tsx'),
        join(path, 'index.d.ts'),
      ]
  const target = candidates.find(candidate => existsSync(candidate) && statSync(candidate).isFile())
  return target ? realpathSync(target) : null
}

export function importTarget(root, project, path, dependency) {
  if (dependency.from === null) return null
  if (dependency.from.startsWith('.')) {
    const target = localTarget(resolve(dirname(join(root, path)), dependency.from))
    if (target) return target
  }
  for (const [alias, targets] of Object.entries(project.compilerOptions.paths ?? {})) {
    const [before, after = ''] = alias.split('*')
    const matches = alias.includes('*')
      ? dependency.from.startsWith(before) && dependency.from.endsWith(after)
      : dependency.from === alias
    if (!matches) continue
    const part = dependency.from.slice(before.length, dependency.from.length - after.length)
    for (const target of targets) {
      const resolved = localTarget(resolve(dirname(project.configFileName), target.replace('*', part)))
      if (resolved) return resolved
    }
  }
  const symbol = project.checker.getSymbolAtLocation(dependency.node)
  const declaration = symbol?.declarations.find(node => node.kind === ts.SyntaxKind.SourceFile)
  return declaration
    ? realpathSync(project.program.getSourceFile(declaration.path)?.fileName ?? declaration.path)
    : null
}

// Hot reload selects installed or dev handler URLs at runtime; see docs/looks/differences-hosts.md.
function isHandlerReload(path, dependency) {
  return (
    path === 'node-host/handler-loader.ts' &&
    dependency.dynamicFunction === 'topLevelLoad' &&
    ts.isIdentifier(dependency.node) &&
    dependency.node.text === 'url'
  )
}

/** The modules the Herdr app supplies to a mod. */
const HERDR_APP_MODULES = ['gpui-kit', 'gpui-base', 'herdr']
/** The Herdr app's modules that only draw. Painting does not fit one file under the size limit. */
const HERDR_DRAWING_MODULES = ['gpui-kit', 'gpui-base']
const isHerdrPaintFile = path => path === 'herdr/src/main.ts' || /^herdr\/src\/paint-[^/]+\.ts$/.test(path)

/**
 * The layers of the code every host shares, lowest first. A file loads code only from its own layer and the layers
 * before it. A type-only import may name a type in any layer, since it loads nothing.
 */
const CORE_LAYERS = ['core/domain', 'core/view', 'core/runtime', 'core/remote']
const LAYER_ORDER = CORE_LAYERS.map(dir => dir.slice('core/'.length)).join(', ')
const layerOf = path => CORE_LAYERS.findIndex(dir => path.startsWith(`${dir}/`))

export function checkImports(root, errors) {
  const rootDir = `${realpathSync(root)}${sep}`
  const coreFiles = existsSync(join(root, 'core')) ? sourceFiles(root, 'core') : []
  for (const path of coreFiles)
    if (layerOf(path) === -1)
      errors.push(`${path} is in no layer. Put it in the folder of its layer: ${CORE_LAYERS.join(', ')}.`)
  const modFiles = sourceFiles(root, 'hooks')
  const nodeHostFiles = existsSync(join(root, 'node-host')) ? sourceFiles(root, 'node-host') : []
  const core = `${rootDir}core${sep}`
  const hooks = `${rootDir}hooks${sep}`
  const types = `${realpathSync(join(root, 'types'))}${sep}`
  const nodeHost = `${rootDir}node-host${sep}`
  const codex = `${realpathSync(join(root, 'codex'))}${sep}`
  const omp = `${rootDir}omp${sep}`
  const herdr = `${rootDir}herdr${sep}`
  const exact = `${rootDir}exact${sep}`
  const antigravity = `${rootDir}antigravity${sep}`
  const sharedTests = `${rootDir}tests${sep}`
  const ompFiles = [
    ...(existsSync(join(root, 'omp/src')) ? sourceFiles(root, 'omp/src') : []),
    ...(existsSync(join(root, 'omp/tests')) ? sourceFiles(root, 'omp/tests') : []),
  ]
  const antigravityFiles = [
    ...(existsSync(join(root, 'antigravity/src')) ? sourceFiles(root, 'antigravity/src') : []),
    ...(existsSync(join(root, 'antigravity/tests')) ? sourceFiles(root, 'antigravity/tests') : []),
  ]
  const herdrFiles = [
    ...(existsSync(join(root, 'herdr/src')) ? sourceFiles(root, 'herdr/src') : []),
    ...(existsSync(join(root, 'herdr/tests')) ? sourceFiles(root, 'herdr/tests') : []),
  ]
  const exactTop = existsSync(join(root, 'exact'))
    ? readdirSync(join(root, 'exact'), { withFileTypes: true })
        .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
        .map(entry => `exact/${entry.name}`)
    : []
  const exactToolRules = existsSync(join(root, 'exact/tools'))
    ? readdirSync(join(root, 'exact/tools'), { withFileTypes: true })
        .filter(entry => entry.isFile() && (entry.name === 'prepare-client.ts' || entry.name.endsWith('-rules.ts')))
        .map(entry => `exact/tools/${entry.name}`)
    : []
  const exactFiles = [
    ...exactTop,
    ...(existsSync(join(root, 'exact/bridge')) ? sourceFiles(root, 'exact/bridge') : []),
    ...(existsSync(join(root, 'exact/tests')) ? sourceFiles(root, 'exact/tests') : []),
    ...exactToolRules,
  ]
  const files = [
    ...coreFiles,
    ...nodeHostFiles,
    ...modFiles,
    ...sourceFiles(root, 'codex/src'),
    ...sourceFiles(root, 'codex/tests'),
    ...ompFiles,
    ...herdrFiles,
    ...exactFiles,
    ...antigravityFiles,
  ]
  const api = new API({ cwd: root })
  try {
    const snapshot = api.updateSnapshot({ openFiles: files.map(path => join(root, path)) })
    const sourceByPath = new Map()
    const sourceFor = (project, path) => {
      const canonical = realpathSync(path)
      if (sourceByPath.has(canonical)) return sourceByPath.get(canonical)
      const source = project?.program.getSourceFile(path) ?? project?.program.getSourceFile(canonical)
      if (source) sourceByPath.set(canonical, source)
      return source
    }
    const modeOf = path =>
      coreFiles.includes(path)
        ? 'core'
        : nodeHostFiles.includes(path)
          ? 'node-host'
          : modFiles.includes(path)
            ? 'mod'
            : ompFiles.includes(path)
              ? 'omp'
              : herdrFiles.includes(path)
                ? 'herdr'
                : exactFiles.includes(path)
                  ? 'exact'
                  : antigravityFiles.includes(path)
                    ? 'antigravity'
                    : 'codex'
    const queue = files.map(path => ({ path, mode: modeOf(path), layer: layerOf(path) }))
    const visited = new Set()
    while (queue.length) {
      const { path, mode, layer } = queue.shift()
      const absolute = join(root, path)
      const project = snapshot.getDefaultProjectForFile(absolute)
      const source = sourceFor(project, absolute)
      if (!source) throw new Error(`Cannot parse ${path}.`)
      const canonical = realpathSync(source.fileName)
      const relative = canonical.startsWith(rootDir) ? canonical.slice(rootDir.length) : path
      const visitKey = `${mode}:${layer}:${canonical}`
      if (visited.has(visitKey)) continue
      visited.add(visitKey)

      for (const dependency of importsOf(source)) {
        const { from } = dependency
        if (from === null) {
          if (!isHandlerReload(relative, dependency))
            errors.push(`${relative} imports a computed module outside the runtime hot-reload loader.`)
          continue
        }
        const target = importTarget(root, project, relative, dependency)
        const targetPath = target?.startsWith(rootDir) ? target.slice(rootDir.length) : null
        if (mode === 'core') {
          if (!target?.startsWith(core) && !target?.startsWith(types))
            errors.push(`${relative} imports '${from}'. Code in core/ imports only core/ and types/.`)
          const toLayer = targetPath ? layerOf(targetPath) : -1
          const loadedFor = layerOf(relative) === -1 ? `, which ${CORE_LAYERS[layer]} loads,` : ''
          if (!dependency.isTypeOnly && layer !== -1 && toLayer > layer)
            errors.push(
              `${relative}${loadedFor} loads '${from}' from ${CORE_LAYERS[toLayer]}. A core file loads code only from its own layer and the layers before it: ${LAYER_ORDER}.`,
            )
        } else if (mode === 'node-host') {
          if (
            !from.startsWith('node:') &&
            !target?.startsWith(nodeHost) &&
            !target?.startsWith(core) &&
            !target?.startsWith(types)
          )
            errors.push(
              `${relative} imports '${from}'. Code in node-host/ imports only node:*, node-host/, core/ and types/.`,
            )
        } else if (mode === 'mod') {
          if (
            target?.startsWith(codex) ||
            target?.startsWith(omp) ||
            target?.startsWith(herdr) ||
            target?.startsWith(exact) ||
            target?.startsWith(nodeHost)
          )
            errors.push(
              `${relative} imports '${from}'. The mod imports only core/, hooks/ and types/ of the inbox's code.`,
            )
        } else if (mode === 'omp') {
          if (target?.startsWith(hooks))
            errors.push(`${relative} imports '${from}', which is the mod's own code. omp can only use core/.`)
          if (target?.startsWith(codex) || target?.startsWith(herdr) || target?.startsWith(exact))
            errors.push(`${relative} imports '${from}'. omp does not import from codex/, herdr/ or exact/.`)
          if (target?.startsWith(sharedTests) && !relative.startsWith('omp/tests/') && !relative.startsWith('tests/'))
            errors.push(`${relative} imports '${from}'. Only omp's tests import the shared session test.`)
          if (from.startsWith('@oh-my-pi/') && relative !== 'omp/src/host.ts')
            errors.push(`${relative} imports '${from}'. Only omp/src/host.ts imports omp's packages.`)
        } else if (mode === 'herdr') {
          if (target?.startsWith(hooks))
            errors.push(
              `${relative} imports '${from}', which is the mod's own code. The Herdr look can only use core/.`,
            )
          if (
            target?.startsWith(codex) ||
            target?.startsWith(omp) ||
            target?.startsWith(exact) ||
            target?.startsWith(nodeHost)
          )
            errors.push(
              `${relative} imports '${from}'. The Herdr look does not import from codex/, omp/, exact/ or node-host/.`,
            )
          if (from === 'herdr' && relative !== 'herdr/src/main.ts')
            errors.push(
              `${relative} imports 'herdr'. Only herdr/src/main.ts imports the Herdr app's state and effects.`,
            )
          if (HERDR_DRAWING_MODULES.includes(from) && !isHerdrPaintFile(relative))
            errors.push(
              `${relative} imports '${from}'. Only herdr/src/main.ts and herdr/src/paint-*.ts draw with the Herdr app's modules.`,
            )
        } else if (mode === 'exact') {
          if (target?.startsWith(hooks))
            errors.push(`${relative} imports '${from}', which is the mod's own code. Exact can only use core/.`)
          if (target?.startsWith(codex) || target?.startsWith(omp) || target?.startsWith(herdr))
            errors.push(`${relative} imports '${from}'. Exact does not import from codex/, omp/ or herdr/.`)
          if (target?.startsWith(sharedTests) && !relative.startsWith('exact/tests/') && !relative.startsWith('tests/'))
            errors.push(`${relative} imports '${from}'. Only exact's tests import shared tests.`)
        } else if (mode === 'antigravity') {
          const isTest = relative.startsWith('antigravity/tests/')
          const isAllowed =
            from.startsWith('node:') ||
            (isTest && from === 'bun:test') ||
            target?.startsWith(antigravity) ||
            target?.startsWith(core) ||
            target?.startsWith(nodeHost) ||
            target?.startsWith(types) ||
            (isTest && target?.startsWith(sharedTests))
          if (!isAllowed)
            errors.push(
              `${relative} imports '${from}'. Code in antigravity/ imports only node:*, antigravity/, core/, node-host/ and types/, and its tests also bun:test and the shared session test.`,
            )
        } else if (target?.startsWith(hooks)) {
          errors.push(`${relative} imports '${from}', which is the mod's own code. Codex can only bundle core/.`)
        } else if (target?.startsWith(exact)) {
          errors.push(`${relative} imports '${from}'. Codex does not import from exact/.`)
        }

        const isHerdrAppModule = mode === 'herdr' && HERDR_APP_MODULES.includes(from)
        const isOwnFile =
          mode === 'mod' ? target?.startsWith(hooks) || target?.startsWith(core) : target?.startsWith(core)
        if (!targetPath || target.split(sep).includes('node_modules') || isHerdrAppModule || isOwnFile) continue
        const targetSource = sourceFor(project, target)
        if (!targetSource) continue
        const loadsCode = mode === 'core' && !dependency.isTypeOnly
        queue.push({
          path: realpathSync(targetSource.fileName).slice(rootDir.length),
          mode,
          layer: loadsCode ? layer : -1,
        })
      }
    }
  } finally {
    api.close()
  }
}
