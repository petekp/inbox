import { hostname } from 'node:os'

let read: Promise<string> | null = null

async function computerName(): Promise<string> {
  try {
    const asked = Bun.spawn(['/usr/sbin/scutil', '--get', 'ComputerName'], { stdout: 'pipe', stderr: 'ignore' })
    const name = (await new Response(asked.stdout).text()).trim()
    if (name !== '') return name
  } catch {
    // Only macOS has scutil.
  }
  return hostname().replace(/\.local$/, '')
}

/** This computer's name as its owner sees it in System Settings, for a page that another device shows. */
export const macName = (): Promise<string> => (read ??= computerName())

/** Whether `name` names this computer only to someone who sits at it. */
export const isUnnamed = (name: string): boolean => /^(this mac|this computer)?$/i.test(name.trim())
