import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { localTarget } from './imports.mjs'
import { API, nameOf, ts } from './ts.mjs'

/** Committed build output, and types/parts, which scripts/build-types.mjs joins into types/index.d.ts instead of importing. */
const SKIPPED_DIRS = ['antigravity/plugin', 'codex/plugin/dist', 'herdr/mods', 'omp/dist', 'types/parts']

/**
 * Exports whose consumer is outside the repo's imports: a host or a tool loads the file, or a script reads it as text.
 * `names` lists the exports that consumer takes, or `'*'` for all of them.
 */
const ENTRY_POINTS = {
  'antigravity/src/server-handler.ts': {
    names: '*',
    why: 'antigravity/src/server-main.ts loads the built handler by URL.',
  },
  'codex/src/server-handler.ts': { names: '*', why: 'codex/src/server-main.ts loads the built handler by URL.' },
  'codex/src/tab.tsx': { names: '*', why: 'codex/build.mjs bundles it as the tab page script.' },
  'tools/inbox-ui-studio/preview/claude-code.js': {
    names: ['atom', 'h', 'Fragment'],
    why: 'tools/inbox-ui-studio/build.mjs resolves claude-code to this module for the mod and its JSX.',
  },
  'tools/inbox-ui-studio/preview/gpui-dom.js': {
    names: [
      'View',
      'div',
      'image',
      'h_flex',
      'v_flex',
      'Textarea',
      'TextareaState',
      'Scrollbar',
      'ScrollHandle',
      'PathBuilder',
      'Background',
    ],
    why: 'tools/inbox-ui-studio/build.mjs resolves gpui-kit and gpui-base to this module for the Herdr preview.',
  },
  'tools/inbox-ui-studio/preview/herdr-app.js': {
    names: [
      'appHome',
      'home',
      'props',
      'panes',
      'shared',
      'setShared',
      'focused',
      'spaces',
      'agents',
      'terminals',
      'theme',
      'settings',
      'readTextFile',
      'writeTextFile',
      'watchFolder',
      'exec',
      'hc',
      'run',
      'window',
    ],
    why: 'tools/inbox-ui-studio/build.mjs resolves herdr to this module for the Herdr preview.',
  },
  'evals/omp-probe.ts': { names: ['default'], why: 'The agent suite loads it into omp with -e.' },
  'fuzz/mod-look.ts': { names: ['fuzzMod'], why: 'fuzz/look-mod.ts writes the test file that imports it.' },
  'herdr/src/main.ts': { names: ['default'], why: 'The Herdr app loads the built mod and renders its default export.' },
  'core/domain/clients.ts': { names: ['CLIENTS'], why: 'scripts/structure/clients.mjs reads it.' },
  'core/domain/client-features.ts': { names: ['FeatureId'], why: 'scripts/structure/clients.mjs reads it.' },
  'core/view/tones.ts': {
    names: ['DARK_TONES', 'LIGHT_TONES', 'SUPPORTING_TEXT_SHARE'],
    why: 'codex/build.mjs reads them for the tab colors.',
  },
  'scripts/build-mcp-tab.mjs': {
    names: ['toneVars', 'assembleTabHtml', 'buildTabScript', 'buildMcpTab'],
    why: 'codex/build.mjs and antigravity/build.mjs import it to build the shared MCP tab HTML.',
  },
  'omp/src/host.ts': { names: ['default'], why: 'omp loads the built bundle and calls its default export.' },
  'exact/app.ts': { names: ['answer', 'grants'], why: 'Exact loads the client data module.' },
  'exact/modules/web/index.js': {
    names: [
      'app',
      'appEnded',
      'connect',
      'element',
      'elementEnded',
      'later',
      'abi',
      'roster',
      'create',
      'setProps',
      'destroy',
    ],
    why: 'Exact Web loads the page module, which also makes the tags its roster names.',
  },
  'exact/tools/client-rules.ts': {
    names: [
      'formatLocal',
      'advanceSelection',
      'advanceMotion',
      'helpLegend',
      'loadKeys',
      'changeFolds',
      'planConnection',
    ],
    why: 'prepare-client.ts bundles these functions for app.ts as client-shared.js.',
  },
  'exact/client-shared.d.ts': {
    names: [
      'formatLocal',
      'advanceSelection',
      'advanceMotion',
      'movePoints',
      'helpLegend',
      'loadKeys',
      'changeFolds',
      'planConnection',
    ],
    why: 'These declarations type the generated client-shared.js imports in app.ts.',
  },
  'exact/app.contract.d.ts': { names: '*', why: 'Exact generates client data-source declarations.' },
  'types/index.d.ts': { names: '*', why: 'scripts/build-types.mjs builds it from types/parts for the mod.' },
  'tools/videos/remotion.config.ts': { names: '*', why: 'Remotion loads it by name.' },
  'tools/videos/src/videos.ts': {
    names: ['TIMELINES'],
    why: 'tools/videos/record/drive.py imports it from the built bundle.',
  },
}

/** The source files Git tracks or would track, so untracked files .gitignore covers, such as recorded takes, are left out. */
function sourceFiles(root) {
  const listed = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const isSkipped = path => SKIPPED_DIRS.some(dir => path.startsWith(`${dir}/`))
  const isSource = path => /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/.test(path)
  return [...new Set(listed.split('\0'))]
    .filter(path => path && isSource(path) && !isSkipped(path) && existsSync(join(root, path)))
    .sort()
}

const isExported = node => node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
const isDefault = node => node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ?? false

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap(element => (ts.isOmittedExpression(element) ? [] : bindingNames(element.name)))
}

/**
 * The names an `import()` takes: those it destructures when it reads `const { a, b } = await import(...)`, and every
 * name otherwise, since the module's object may be used whole.
 */
function dynamicImportNames(call) {
  const awaited = call.parent
  const declaration = awaited && ts.isAwaitExpression(awaited) ? awaited.parent : null
  const pattern = declaration && ts.isVariableDeclaration(declaration) ? declaration.name : null
  if (!pattern || !ts.isObjectBindingPattern(pattern) || pattern.elements.some(e => e.dotDotDotToken)) return ['*']

  const names = pattern.elements.map(e => nameOf(e.propertyName ?? e.name))

  return names.includes(null) ? ['*'] : names
}

/**
 * Value re-export barrels that intentionally re-export from another module (e.g. a bundle entry point).
 * Type-only re-exports (`export type { ... } from '...'`) are always allowed.
 */
const REEXPORT_BARRELS = {
  'codex/src/server-tools.ts': 'Server tool module facade re-exporting shared MCP tab helpers.',
  'codex/src/state.ts': 'Codex state module facade re-exporting statePath from node-host/session-state.',
  'codex/src/tab-status-steps.ts': 'Tab status motion facade re-exporting goal/status motion helpers.',
  'core/view/row-motion.ts': 'Row motion facade re-exporting fade constants and helpers from row-fade.',
  'evals/agent-cli.ts': 'Agent CLI facade re-exporting PROBE from probe-tools.',
  'exact/bridge/commands.ts': 'Exact commands facade re-exporting pruneExpiredReceipts from receipt-store.',
  'exact/bridge/receipt-store.ts': 'Receipt store facade re-exporting atomicWritePrivateFile and isFinalState.',
  'exact/tools/client-rules.ts': 'prepare-client.ts bundles these functions for app.ts as client-shared.js.',
  'hooks/pane/pane-sizes.ts': 'Pane sizes facade re-exporting DESKTOP_LINE_PT from core/view/layout.',
  'node-host/session-state.ts': 'Session state facade re-exporting statePath from session-files.',
  'omp/src/state.ts': 'omp state module facade re-exporting statePath from node-host/session-files.',
}

/** The names a file exports itself, and each module it takes names from: `'*'` for every name. */
function scan(source) {
  const exported = []
  const uses = []
  const valueReexports = []
  const importedValueFrom = new Map()
  const use = (specifier, names) => {
    if (specifier && (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier)))
      uses.push({ from: specifier.text, names })
  }
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause
      if (clause && !clause.isTypeOnly) {
        const mod = statement.moduleSpecifier.text
        if (clause.name) importedValueFrom.set(clause.name.text, mod)
        const nb = clause.namedBindings
        if (nb && ts.isNamespaceImport(nb)) importedValueFrom.set(nb.name.text, mod)
        else if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) if (!el.isTypeOnly) importedValueFrom.set(el.name.text, mod)
        }
      }
    }
  }
  for (const statement of source.statements) {
    if (ts.isModuleDeclaration(statement)) continue
    if (ts.isExportAssignment(statement)) {
      exported.push('default')
      if (!statement.isExportEquals && ts.isIdentifier(statement.expression)) {
        const from = importedValueFrom.get(statement.expression.text)
        if (from) valueReexports.push(from)
      }
    } else if (ts.isExportDeclaration(statement)) {
      const specifiers =
        statement.exportClause && ts.isNamedExports(statement.exportClause) ? statement.exportClause.elements : null
      if (statement.moduleSpecifier) {
        use(statement.moduleSpecifier, specifiers ? specifiers.map(s => nameOf(s.propertyName ?? s.name)) : ['*'])
        const isAllTypeOnly = statement.isTypeOnly || (specifiers !== null && specifiers.every(s => s.isTypeOnly))
        if (!isAllTypeOnly) valueReexports.push(statement.moduleSpecifier.text)
      } else if (!statement.isTypeOnly && specifiers) {
        for (const s of specifiers) {
          if (s.isTypeOnly) continue
          const local = nameOf(s.propertyName ?? s.name)
          const from = local ? importedValueFrom.get(local) : undefined
          if (from) valueReexports.push(from)
        }
      }
      if (specifiers) exported.push(...specifiers.map(s => nameOf(s.name)))
    } else if (isExported(statement)) {
      if (ts.isVariableStatement(statement))
        exported.push(...statement.declarationList.declarations.flatMap(d => bindingNames(d.name)))
      else exported.push(isDefault(statement) ? 'default' : statement.name.text)
    }
  }
  const visit = node => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      const names = []
      if (clause?.name) names.push('default')
      if (bindings && ts.isNamespaceImport(bindings)) names.push('*')
      else if (bindings) names.push(...bindings.elements.map(s => nameOf(s.propertyName ?? s.name)))
      use(node.moduleSpecifier, names)
    } else if (ts.isImportTypeNode(node)) {
      const qualifier = node.qualifier
      let first = qualifier
      while (first && ts.isQualifiedName(first)) first = first.left
      use(node.argument.literal, [first ? first.text : '*'])
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      use(node.arguments[0], node.expression.kind === ts.SyntaxKind.ImportKeyword ? dynamicImportNames(node) : ['*'])
    } else if (ts.isJsxAttribute(node) && nameOf(node.name) === 'module' && node.initializer) {
      use(node.initializer, ['default'])
    }
    node.forEachChild(visit)
  }
  visit(source)

  return { exported, uses, valueReexports: [...new Set(valueReexports)] }
}

/** The mod's hooks modules, as hooks/hooks.json names them. The engine calls their exports. */
function hooksModules(root) {
  const path = join(root, 'hooks/hooks.json')
  const config = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
  return (config?.modules ?? []).map(path => relative(root, resolve(root, 'hooks', path)))
}

export function checkExports(root, errors) {
  const rootDir = realpathSync(root)
  const files = sourceFiles(rootDir)
  const used = new Map(files.map(path => [path, new Set()]))
  const exportsOf = new Map()
  const reexportsOf = new Map()
  const api = new API({ cwd: rootDir })
  try {
    const snapshot = api.updateSnapshot({ openFiles: files.map(path => join(rootDir, path)) })
    for (const path of files) {
      const absolute = join(rootDir, path)
      const source = snapshot.getDefaultProjectForFile(absolute)?.program.getSourceFile(absolute)
      if (!source) throw new Error(`Cannot parse ${path}.`)
      const { exported, uses, valueReexports } = scan(source)
      exportsOf.set(path, exported)
      if (valueReexports.length > 0 && !path.includes('tests/') && !path.endsWith('.spec.ts'))
        reexportsOf.set(path, valueReexports)
      for (const { from, names } of uses) {
        if (!from.startsWith('.')) continue
        const target = localTarget(resolve(dirname(absolute), from))
        const targetPath = target && relative(rootDir, target)
        for (const name of names) used.get(targetPath)?.add(name)
      }
    }
  } finally {
    api.close()
  }
  for (const path of hooksModules(rootDir)) used.get(path)?.add('*')
  for (const [path, { names }] of Object.entries(ENTRY_POINTS))
    for (const name of [names].flat()) used.get(path)?.add(name)
  for (const [path, targets] of reexportsOf) {
    if (REEXPORT_BARRELS[path]) continue
    for (const from of targets)
      errors.push(
        `${path} re-exports values from '${from}'. Import directly from the declaring module instead of adding a re-export bridge.`,
      )
  }
  if (existsSync(join(rootDir, 'exact/tools/client-rules.ts'))) {
    for (const path of Object.keys(REEXPORT_BARRELS))
      if (!reexportsOf.has(path))
        errors.push(`REEXPORT_BARRELS lists ${path}, which no longer re-exports values; remove stale entry.`)
  }
  for (const [path, exported] of exportsOf) {
    const names = used.get(path)
    for (const name of exported)
      if (!names.has(name) && !names.has('*'))
        errors.push(
          `${path} exports ${name}, which nothing imports. Drop the export, or list a real entry point in scripts/structure/exports.mjs.`,
        )
  }
}
