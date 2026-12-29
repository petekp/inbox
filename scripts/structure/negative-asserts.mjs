import { ts, unwrap } from './ts.mjs'

const NEGATIVE = new Set(['notEqual', 'notStrictEqual', 'notDeepEqual', 'notDeepStrictEqual', 'doesNotMatch'])
const EQUALITY = new Set([
  'notEqual',
  'notStrictEqual',
  'notDeepEqual',
  'notDeepStrictEqual',
  'toBe',
  'toEqual',
  'toStrictEqual',
])
const NULL_LOOKUPS = new Set(['querySelector', 'getElementById', 'closest'])
const LOOKUPS = new Set([...NULL_LOOKUPS, 'at', 'find', 'findLast', 'get'])
const PRESENCE = new Set(['ok', 'toBeDefined', 'toBeTruthy', 'toMatch', 'toMatchObject', 'toContain', 'match'])

export function assertMethod(callee, names) {
  if (ts.isIdentifier(callee)) return names.modules.has(callee.text) ? 'ok' : names.compares.get(callee.text)
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    names.modules.has(callee.expression.text)
  )
    return callee.name.text
}

function assertion(call, names) {
  if (!ts.isCallExpression(call)) return
  const callee = call.expression
  if (ts.isPropertyAccessExpression(callee)) {
    const target = callee.expression
    const negative = ts.isPropertyAccessExpression(target) && target.name.text === 'not'
    const test = negative ? target.expression : target
    if (ts.isCallExpression(test) && ts.isIdentifier(test.expression) && names.expect.has(test.expression.text))
      return { actual: test.arguments[0], method: callee.name.text, expected: call.arguments[0], negative }
  }
  const method = assertMethod(callee, names)
  if (!method) return
  const [actual, expected] = call.arguments
  if (method === 'ok' && actual) {
    const value = unwrap(actual)
    if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.ExclamationToken)
      return { actual: value.operand, method: 'not', negative: true }
    if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)
      return { actual: value.left, method: 'notStrictEqual', expected: value.right, negative: true }
  }
  return { actual, method, expected, negative: NEGATIVE.has(method) }
}

function precedingStatements(call) {
  const statement = call.parent
  if (!ts.isExpressionStatement(statement)) return []
  const statements = statement.parent.statements
  return statements ? statements.slice(0, statements.indexOf(statement)).reverse() : []
}

function previousCheck(previous, names) {
  if (!previous) return
  if (
    ts.isIfStatement(previous) &&
    ts.isPrefixUnaryExpression(previous.expression) &&
    previous.expression.operator === ts.SyntaxKind.ExclamationToken &&
    ts.isThrowStatement(previous.thenStatement)
  )
    return previous.expression.operand
  if (!ts.isExpressionStatement(previous)) return
  const check = assertion(previous.expression, names)
  if (!check || check.negative) return
  if (PRESENCE.has(check.method)) return check.actual
  if (
    ['toBe', 'toEqual', 'equal', 'strictEqual'].includes(check.method) &&
    check.expected &&
    ts.isLiteralExpression(check.expected)
  )
    return check.actual
}

function methodOf(node) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ''
}

function sameValue(node, guard) {
  if (!guard || node.getText() !== guard.getText()) return false
  while (!ts.isIdentifier(node)) {
    if (ts.isCallExpression(node) && methodOf(node) === 'at') node = node.expression
    else if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) node = node.expression
    else return false
  }
  return true
}

function mayBeMissing(value, guard, method, expected) {
  const compares = EQUALITY.has(method)
  const rejectsNull = method === 'toBeNull' || (compares && expected?.kind === ts.SyntaxKind.NullKeyword)
  const rejectsUndefined =
    method === 'toBeUndefined' || (compares && expected && ts.isIdentifier(expected) && expected.text === 'undefined')
  let node = unwrap(value)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    if (rejectsNull && node.right.kind === ts.SyntaxKind.NullKeyword) return false
    if (
      compares &&
      expected &&
      ts.isStringLiteral(node.right) &&
      ts.isStringLiteral(expected) &&
      node.right.text === expected.text
    )
      return false
    node = unwrap(node.left)
  } else if (rejectsUndefined) return NULL_LOOKUPS.has(methodOf(node))
  if (sameValue(node, guard)) return false
  const lookup = methodOf(node)
  const indexed = ts.isElementAccessExpression(node)
  while (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    if (node.questionDotToken && !sameValue(node.expression, guard)) return true
    node = unwrap(node.expression)
  }
  if (method === 'not' || (rejectsNull && NULL_LOOKUPS.has(lookup))) return false
  return indexed || LOOKUPS.has(lookup)
}

export function negativeAssert(call, names) {
  const check = assertion(call, names)
  if (!check?.negative || !check.actual) return
  const { actual, method, expected } = check
  if (['toBeDefined', 'toBeFalsy', 'toThrow'].includes(method)) return
  const previous = precedingStatements(call)
  const guard = previousCheck(previous[0], names)
  const unsafe = (value, other) => {
    if (!value) return false
    if (ts.isIdentifier(value)) {
      for (const statement of previous) {
        if (sameValue(value, previousCheck(statement, names))) return false
        if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue
        const binding = statement.declarationList.declarations.find(
          d => ts.isIdentifier(d.name) && d.name.text === value.text,
        )
        if (binding) return binding.initializer && mayBeMissing(binding.initializer, undefined, method, other)
      }
    }
    return mayBeMissing(value, guard, method, other)
  }
  if (unsafe(actual, expected)) return actual
  if (EQUALITY.has(method) && unsafe(expected, actual)) return expected
}
