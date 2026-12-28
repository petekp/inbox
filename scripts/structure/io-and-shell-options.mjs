import { nameOf, ts } from './ts.mjs'

const DYNAMIC_KEY = Symbol('dynamic')

export function unwrapExpr(node) {
  let cur = node
  while (cur) {
    if (
      ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isTypeAssertion(cur) ||
      ts.isNonNullExpression(cur) ||
      (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(cur))
    ) {
      cur = cur.expression
    } else break
  }
  return cur
}

export function propKeyName(name) {
  if (!name) return null
  const direct = nameOf(name)
  if (direct !== null) return direct
  if (ts.isNoSubstitutionTemplateLiteral(name)) return name.text
  if (ts.isComputedPropertyName(name)) {
    const inner = unwrapExpr(name.expression)
    if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text
    return DYNAMIC_KEY
  }
  return null
}

/**
 * Maps TS 7 symbol ids to their live AST declaration nodes inside `source`.
 * In TypeScript 7 (`typescript/unstable/sync`), `sym.valueDeclaration` is a handle without `.parent` or `.initializer`.
 */
export function buildDeclIndex(source, checker) {
  const byId = new Map()
  if (!checker) return byId
  const register = (nameNode, declNode) => {
    if (!nameNode) return
    if (ts.isIdentifier(nameNode)) {
      const sym = checker.getSymbolAtLocation(nameNode)
      if (sym && sym.id !== undefined) byId.set(sym.id, declNode)
    } else if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
      for (const el of nameNode.elements) {
        if (!ts.isOmittedExpression(el)) register(el.name, el)
      }
    }
  }
  const visit = node => {
    if (ts.isImportSpecifier(node)) register(node.name, node)
    else if (ts.isImportClause(node) && node.name) register(node.name, node)
    else if (ts.isNamespaceImport(node)) register(node.name, node)
    else if (ts.isVariableDeclaration(node)) register(node.name, node)
    else if (ts.isParameterDeclaration(node)) register(node.name, node)
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) register(node.name, node)
    else if (ts.isCatchClause(node) && node.variableDeclaration)
      register(node.variableDeclaration.name, node.variableDeclaration)
    node.forEachChild(visit)
  }
  visit(source)
  return byId
}

export function declOf(ident, checker, declBySymId) {
  if (!checker || !ident) return null
  const sym = checker.getSymbolAtLocation(ident)
  if (!sym || sym.id === undefined) return null
  return declBySymId.get(sym.id) ?? null
}

export function isConstVarDecl(decl) {
  return (
    !!decl &&
    ts.isVariableDeclaration(decl) &&
    !!decl.parent &&
    ts.isVariableDeclarationList(decl.parent) &&
    Boolean(decl.parent.flags & ts.NodeFlags.Const)
  )
}

function rootIdentOf(expr) {
  let cur = unwrapExpr(expr)
  while (cur) {
    if (ts.isIdentifier(cur)) return cur
    if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) cur = unwrapExpr(cur.expression)
    else return null
  }
  return null
}

export function collectMutations(source, checker, declBySymId) {
  const mutatedDecls = new Set()
  const shellMutatedDecls = new Set()
  const markTarget = (targetExpr, propKey) => {
    const root = rootIdentOf(targetExpr)
    const decl = declOf(root, checker, declBySymId)
    if (!decl) return
    mutatedDecls.add(decl)
    if (propKey === 'shell' || propKey === DYNAMIC_KEY) shellMutatedDecls.add(decl)
  }
  const visit = node => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = unwrapExpr(node.left)
      if (ts.isPropertyAccessExpression(left)) markTarget(left.expression, nameOf(left.name))
      else if (ts.isElementAccessExpression(left)) {
        const arg = unwrapExpr(left.argumentExpression)
        const key = ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : DYNAMIC_KEY
        markTarget(left.expression, key)
      }
    } else if (ts.isDeleteExpression(node)) {
      const inner = unwrapExpr(node.expression)
      if (ts.isPropertyAccessExpression(inner)) markTarget(inner.expression, nameOf(inner.name))
      else if (ts.isElementAccessExpression(inner)) {
        const arg = unwrapExpr(inner.argumentExpression)
        const key = ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : DYNAMIC_KEY
        markTarget(inner.expression, key)
      }
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const obj = unwrapExpr(node.expression.expression)
      const method = nameOf(node.expression.name)
      if (
        ts.isIdentifier(obj) &&
        ((obj.text === 'Object' &&
          (method === 'assign' || method === 'defineProperty' || method === 'defineProperties')) ||
          (obj.text === 'Reflect' && method === 'set')) &&
        node.arguments[0]
      ) {
        markTarget(node.arguments[0], DYNAMIC_KEY)
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
  return { mutatedDecls, shellMutatedDecls }
}

function resolveObjectExpr(expr, ctx, requireImmutable, active = new Set()) {
  const { checker, declBySymId, mutatedDecls } = ctx
  const node = unwrapExpr(expr)
  if (!node) return null
  if (ts.isObjectLiteralExpression(node)) return node
  if (ts.isIdentifier(node)) {
    const decl = declOf(node, checker, declBySymId)
    if (!decl || !isConstVarDecl(decl) || !decl.initializer) return null
    if (requireImmutable && mutatedDecls.has(decl)) return null
    if (active.has(decl)) return null
    active.add(decl)
    const found = resolveObjectExpr(decl.initializer, ctx, requireImmutable, active)
    active.delete(decl)
    return found
  }
  return null
}

function isLiteralWx(expr, ctx, active = new Set()) {
  const { checker, declBySymId, mutatedDecls } = ctx
  const node = unwrapExpr(expr)
  if (!node) return false
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text === 'wx'
  if (ts.isIdentifier(node)) {
    const decl = declOf(node, checker, declBySymId)
    if (!decl || !isConstVarDecl(decl) || !decl.initializer || mutatedDecls.has(decl) || active.has(decl)) return false
    active.add(decl)
    const result = isLiteralWx(decl.initializer, ctx, active)
    active.delete(decl)
    return result
  }
  return false
}

export function isExclusiveCreate(call, ctx) {
  const arg = call.arguments[2]
  if (!arg) return false
  const opts = resolveObjectExpr(arg, ctx, true)
  if (!opts) return false
  let isWx = false
  for (const prop of opts.properties) {
    if (ts.isSpreadAssignment(prop)) {
      isWx = false
    } else if (ts.isPropertyAssignment(prop)) {
      const key = propKeyName(prop.name)
      if (key === 'flag') isWx = isLiteralWx(prop.initializer, ctx)
      else if (key === DYNAMIC_KEY) isWx = false
    } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'flag') {
      isWx = isLiteralWx(prop.name, ctx)
    }
  }
  return isWx
}

function typeShellSafety(expr, checker) {
  if (!checker || !expr) return 'absent'
  const type = checker.getTypeAtLocation(expr)
  if (!type) return 'absent'
  const shellProp = checker.getPropertyOfType(type, 'shell')
  if (!shellProp) return 'absent'
  const propType = checker.getTypeOfSymbol(shellProp)
  if (!propType) return 'unsafe'
  const str = checker.typeToString(propType)
  if (!str) return 'absent'
  if (/^(?:false|undefined|never|false \| undefined|undefined \| false)$/.test(str)) return 'safe'
  if (str === 'true') return 'true'
  return 'unsafe'
}

function shellValueSafety(expr, ctx, active = new Set()) {
  const { checker, declBySymId } = ctx
  const node = unwrapExpr(expr)
  if (!node) return 'safe'
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'safe'
  if (ts.isIdentifier(node) && node.text === 'undefined') return 'safe'
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true'
  if (ts.isIdentifier(node)) {
    const decl = declOf(node, checker, declBySymId)
    if (decl && isConstVarDecl(decl) && decl.initializer && !active.has(decl)) {
      active.add(decl)
      const res = shellValueSafety(decl.initializer, ctx, active)
      active.delete(decl)
      return res
    }
  }
  return 'unsafe'
}

function dynamicKeyCanMatchShell(expr, checker) {
  if (!checker || !expr) return true
  const type = checker.getTypeAtLocation(expr)
  if (!type) return true
  const members = typeof type.isUnionType === 'function' && type.isUnionType() ? type.getTypes() : [type]
  return members.some(m => {
    if (typeof m.isStringLiteralType === 'function' && m.isStringLiteralType()) return m.value === 'shell'
    const text = checker.typeToString(m)
    return text === 'string' || text === 'any' || text === 'unknown' || text === 'PropertyKey'
  })
}

function objectShellSafety(obj, ctx, active = new Set()) {
  const { checker, declBySymId, shellMutatedDecls, shellMemo } = ctx
  if (shellMemo.has(obj)) return shellMemo.get(obj)
  if (active.has(obj)) return 'unsafe'
  active.add(obj)
  let state = 'absent'
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const spreadExpr = unwrapExpr(prop.expression)
      const spreadDecl = ts.isIdentifier(spreadExpr) ? declOf(spreadExpr, checker, declBySymId) : null
      if (spreadDecl && shellMutatedDecls.has(spreadDecl)) {
        state = 'unsafe'
        continue
      }
      const spreadObj = resolveObjectExpr(spreadExpr, ctx, false, active)
      if (spreadObj) {
        const inner = objectShellSafety(spreadObj, ctx, active)
        if (inner !== 'absent') state = inner
      } else {
        const fromType = typeShellSafety(spreadExpr, checker)
        if (fromType !== 'absent') state = fromType
      }
    } else if (ts.isPropertyAssignment(prop)) {
      const key = propKeyName(prop.name)
      if (key === 'shell') {
        state = shellValueSafety(prop.initializer, ctx, active)
      } else if (key === DYNAMIC_KEY && ts.isComputedPropertyName(prop.name)) {
        if (dynamicKeyCanMatchShell(prop.name.expression, checker)) {
          const valState = shellValueSafety(prop.initializer, ctx, active)
          if (valState !== 'safe') state = valState
        }
      }
    } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'shell') {
      state = shellValueSafety(prop.name, ctx, active)
    }
  }
  active.delete(obj)
  shellMemo.set(obj, state)
  return state
}

export function unsafeShellLabel(call, ctx) {
  const { checker, declBySymId, shellMutatedDecls } = ctx
  for (let i = 1; i < call.arguments.length; i++) {
    const arg = unwrapExpr(call.arguments[i])
    const argDecl = ts.isIdentifier(arg) ? declOf(arg, checker, declBySymId) : null
    if (argDecl && shellMutatedDecls.has(argDecl)) return '`shell` option'
    const obj = resolveObjectExpr(arg, ctx, false)
    if (obj) {
      const safety = objectShellSafety(obj, ctx)
      if (safety === 'true') return '`shell: true`'
      if (safety === 'unsafe') return '`shell` option'
      continue
    }
    const fromType = typeShellSafety(arg, checker)
    if (fromType === 'true') return '`shell: true`'
    if (fromType === 'unsafe') return '`shell` option'
  }
  return null
}
