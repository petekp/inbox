import type { Result } from '../app.contract'

export type Locator = {
  click: () => Promise<void>
  evaluate: <Given, Result>(work: (element: Element, given: Given) => Promise<Result>, given: Given) => Promise<Result>
  fill: (text: string) => Promise<void>
  filter: (options: { hasText: string }) => Locator
  focus: () => Promise<void>
  getAttribute: (name: string) => Promise<string | null>
  getByRole: (role: string, options: { name: string; exact: boolean }) => Locator
  getByTestId: (id: RegExp) => Locator
  inputValue: () => Promise<string>
  press: (key: string) => Promise<void>
  pressSequentially: (text: string) => Promise<void>
}

export type Page = {
  evaluate: <Given, Result>(work: (given: Given) => Result, given?: Given) => Promise<Result>
  getByTestId: (id: string | RegExp) => Locator
  getByRole: (role: string, options: { name: RegExp }) => Locator
  goto: (url: string) => Promise<unknown>
  keyboard: Record<'press' | 'down' | 'up', (key: string) => Promise<void>>
  locator: (selector: string) => { innerText: () => Promise<string> }
  mouse: { move: (x: number, y: number) => Promise<void>; down: () => Promise<void>; up: () => Promise<void> }
  on: (event: 'pageerror', listener: (error: Error) => void) => void
  setDefaultTimeout: (ms: number) => void
  setViewportSize: (size: { width: number; height: number }) => Promise<void>
}
type Answer = { json: () => Promise<unknown> }
type Route = {
  request: () => { url: () => string; postDataJSON: () => unknown }
  fetch: () => Promise<Answer>
  abort: () => Promise<void>
  continue: () => Promise<void>
  fulfill: (
    answer:
      | { response?: Answer; json: Result<'press'> | Omit<Result<'loadInbox'>, 'projects'> }
      | { status: number; headers: Record<string, string>; body: string },
  ) => Promise<void>
}
export type BrowserContext = {
  addCookies: (cookies: { name: string; value: string; url: string }[]) => Promise<void>
  addInitScript: (script: () => void) => Promise<void>
  newPage: () => Promise<Page>
  route: (pattern: string, handler: (route: Route) => Promise<void>) => Promise<void>
  unrouteAll: (options: { behavior: 'ignoreErrors' }) => Promise<void>
}
