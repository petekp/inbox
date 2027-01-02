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

test('an HTML preview draws in a frame that may run its script and nothing more, and opens whole in its own tab', async () => {
  const { page, shot, links } = await drawn({ Mock: '/work/mock one.html' })
  const frame = shot('Mock').querySelector('iframe')
  assert.equal(frame?.getAttribute('src'), 'file:///work/mock%20one.html')
  assert.equal(frame?.getAttribute('sandbox'), 'allow-scripts')
  assert.deepEqual(links('Mock'), ['file:///work/mock%20one.html'])
  await page.happyDOM.close()
})

test('a preview links to a local file or an https page, and any other address is only named', async () => {
  const { page, shot, links } = await drawn({
    Shot: '/work/shot.png',
    Vector: '/work/logo.svg',
    Site: 'https://example.com/design',
    Script: 'javascript:alert(1)',
    Plain: 'http://example.com/shot.png',
    Data: 'data:text/html,<p>hi',
  })
  assert.deepEqual(links('Shot'), ['file:///work/shot.png', 'file:///work/shot.png'])
  assert.deepEqual(links('Vector'), ['file:///work/logo.svg', 'file:///work/logo.svg'])
  assert.deepEqual(links('Site'), ['https://example.com/design', 'https://example.com/design'])
  assert.equal(shot('Site').querySelector('.media')?.textContent, 'https://example.com/design')
  for (const name of ['Script', 'Plain', 'Data']) {
    assert.deepEqual(links(name), [])
    assert.equal(shot(name).querySelector('img, iframe') === null, true)
  }
  await page.happyDOM.close()
})
