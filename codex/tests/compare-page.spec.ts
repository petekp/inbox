import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Window } from 'happy-dom'

const TEMPLATE = readFileSync(join(process.cwd(), '..', 'hooks', 'compare-page.html'), 'utf8')

async function drawn(previews: Record<string, string>) {
  const page = new Window({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      disableIframePageLoading: true,
    },
  })
  const choices = Object.entries(previews).map(([name, preview]) => ({ name, preview }))
  page.document.write(`${TEMPLATE}${JSON.stringify({ choices })}`)
  page.document.dispatchEvent(new page.Event('DOMContentLoaded'))
  await page.happyDOM.waitUntilComplete()
  const shot = (name: string) => {
    const found = [...page.document.querySelectorAll('.shot')].find(s => s.textContent?.includes(name))
    if (!found) throw new Error(`no preview for ${name}`)
    return found
  }
  const links = (name: string) => [...shot(name).querySelectorAll('a')].map(a => a.getAttribute('href'))

  return { page, shot, links }
}

test('an HTML preview draws in a frame that may run its script and nothing more, with no link that opens it in a tab', async () => {
  const { page, shot, links } = await drawn({ Mock: '/work/mock one.html' })
  const frame = shot('Mock').querySelector('iframe')
  assert.equal(frame?.getAttribute('src'), 'file:///work/mock%20one.html')
  assert.equal(frame?.getAttribute('sandbox'), 'allow-scripts')
  assert.deepEqual(links('Mock'), [])
  assert.equal(shot('Mock').querySelector('button')?.textContent, 'Open full size')
  await page.happyDOM.close()
})

test('an image and a web page keep a link that opens them, and a local file that could run a script has none', async () => {
  const { page, shot, links } = await drawn({
    Shot: '/work/shot.png',
    Site: 'https://example.com/design',
    Vector: '/work/logo.svg',
    Named: '/work/shot.png?x',
    Markup: '/work/mock.xhtml',
    Other: 'javascript:alert(1)',
  })
  assert.deepEqual(links('Shot'), ['file:///work/shot.png', 'file:///work/shot.png'])
  assert.deepEqual(links('Site'), ['https://example.com/design', 'https://example.com/design'])
  for (const name of ['Vector', 'Named', 'Markup', 'Other']) assert.deepEqual(links(name), [])
  assert.equal(shot('Vector').querySelector('img')?.getAttribute('src'), 'file:///work/logo.svg')
  await page.happyDOM.close()
})
