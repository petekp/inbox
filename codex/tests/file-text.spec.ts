import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { copyFileText } from '../../core/domain/file-text'
import { ranHere, tempDir } from './helpers'

function copier() {
  const root = realpathSync(tempDir())
  const copy = async (path: string, folder: string | null = root) => {
    const copied: string[] = []
    const error = await copyFileText(
      async args => ranHere(args),
      path,
      folder,
      text => {
        copied.push(text)
        return null
      },
    )
    return error ?? copied
  }
  const add = (name: string, content: string | Uint8Array) => {
    writeFileSync(join(root, name), content)
    return join(root, name)
  }

  return { root, copy, add }
}

test("a file's text is copied whole and unchanged, from an absolute path, the session's folder or a link", async () => {
  const { root, copy, add } = copier()
  const text = '\n  Résumé 👋\n$(echo no) end\n\n'
  assert.deepEqual(await copy(add('my reply.md', text)), [text])
  assert.deepEqual(await copy('my reply.md'), [text])
  assert.deepEqual(await copy('./my reply.md'), [text])
  symlinkSync(join(root, 'my reply.md'), join(root, 'link.md'))
  assert.deepEqual(await copy('link.md'), [text])
  add('-n', text)
  assert.deepEqual(await copy('-n'), [text])
})

test('a file that is gone, empty, too large or no text says why and copies nothing', async () => {
  const { root, copy, add } = copier()
  mkdirSync(join(root, 'drafts'))
  add('empty.md', '')
  add('large.md', 'x'.repeat(1024 * 1024 + 1))
  add('picture.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]))
  add('nul.bin', 'a\0b')
  assert.equal(await copy('gone.md'), 'it no longer exists')
  assert.equal(await copy('drafts'), 'it is not a file')
  assert.equal(await copy('/dev/zero'), 'it is not a file')
  assert.equal(await copy('empty.md'), 'it is empty')
  assert.equal(await copy('large.md'), 'it is over 1 MB')
  assert.equal(await copy('picture.png'), 'it is not a text file')
  assert.equal(await copy('nul.bin'), 'it is not a text file')
  assert.equal(await copy('reply.md', null), "the session's folder is not known")
})

test('a file that grows while it is read says so and copies nothing', async () => {
  const { add } = copier()
  const path = add('growing.md', 'x'.repeat(1024 * 1024 - 1))
  const head = add('head', '#!/bin/sh\necho more >> "$3"\nexec /usr/bin/head "$@"\n')
  chmodSync(head, 0o755)
  const run = async (args: string[]) => ranHere(['env', `PATH=${dirname(head)}:/usr/bin:/bin`, ...args])
  assert.equal(await copyFileText(run, path, null, () => null), 'it changed while the inbox read it')
})

test('a file of exactly the limit is copied whole', async () => {
  const { copy, add } = copier()
  add('full.md', 'x'.repeat(1024 * 1024))
  assert.equal((await copy('full.md'))[0]?.length, 1024 * 1024)
})
