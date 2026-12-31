import type { Result } from '../app.contract'

export type Locator = {
  click: () => Promise<void>
  evaluate: <Given, Result>(work: (element: Element, given: Given) => Promise<Result>, given: Given) => Promise<Result>
  fill: (text: string) => Promise<void>
  filter: (options: { hasText: string }) => Locator
  getAttribute: (name: string) => Promise<string | null>
  getByRole: (role: string, options: { name: string; exact: boolean }) => Locator
  getByTestId: (id: RegExp) => Locator
  inputValue: () => Promise<string>
  press: (key: string) => Promise<void>
  pressSequentially: (text: string) => Promise<void>
}

export type Page = {
  getByTestId: (id: string | RegExp) => Locator
  goto: (url: string) => Promise<unknown>
  locator: (selector: string) => { innerText: () => Promise<string> }
  on: (event: 'pageerror', listener: (error: Error) => void) => void
  setDefaultTimeout: (ms: number) => void
  setViewportSize: (size: { width: number; height: number }) => Promise<void>
}
type Route = {
  request: () => { url: () => string; postDataJSON: () => unknown }
  fetch: () => Promise<{ json: () => Promise<unknown> }>
  abort: () => Promise<void>
  continue: () => Promise<void>
  fulfill: (answer: { json: Result<'press'> | Result<'loadInbox'> }) => Promise<void>
}
export type BrowserContext = {
  addCookies: (cookies: { name: string; value: string; url: string }[]) => Promise<void>
  newPage: () => Promise<Page>
  route: (pattern: string, handler: (route: Route) => Promise<void>) => Promise<void>
}
