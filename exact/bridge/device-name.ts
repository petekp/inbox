const SYSTEMS = [
  ['iPhone', /iPhone/],
  ['iPad', /iPad/],
  ['Android', /Android/],
  ['Mac', /Macintosh/],
  ['Windows', /Windows/],
  ['Linux', /Linux/],
] as const
const BROWSERS = [
  ['Edge', /Edg(iOS|A)?\//],
  ['Firefox', /(Firefox|FxiOS)\//],
  ['Chrome', /(Chrome|CriOS)\//],
  ['Safari', /Safari\//],
] as const
const APP_NAME = 'Inbox app'
const OTHER = 'Browser'

const NAMES: ReadonlySet<string> = new Set([
  APP_NAME,
  ...[...BROWSERS.map(([name]) => name), OTHER].flatMap(browser => [
    browser,
    ...SYSTEMS.map(([system]) => `${browser} on ${system}`),
  ]),
])

export const isDeviceName = (value: unknown): value is string => typeof value === 'string' && NAMES.has(value)

/** The name a device is listed under, always one of a fixed set, since the request's own text can say anything. */
export function deviceName(userAgent: string, isBrowser: boolean): string {
  if (!isBrowser) return APP_NAME
  const browser = BROWSERS.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? OTHER
  const system = SYSTEMS.find(([, pattern]) => pattern.test(userAgent))?.[0]
  return system === undefined ? browser : `${browser} on ${system}`
}
