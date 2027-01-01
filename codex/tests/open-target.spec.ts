import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { isShownInFinder, openTarget } from '../../core/domain/open-targets'
import type { Run } from '../../core/domain/gh'
import { ranHere, tempDir } from './helpers'

function opener({ hasApp = true } = {}) {
  const root = realpathSync(tempDir())
  const opened: string[][] = []
  const run: Run = async args => {
    if (args[0] !== 'open') return ranHere(args)
    opened.push(args.slice(1))
    return { code: hasApp || args.length > 2 ? 0 : 1, stdout: '', stderr: '' }
  }
  const open = async (name: string) => {
    opened.length = 0
    const error = await openTarget(run, name, root, root)
    return error ?? opened.flat()
  }
  const add = (name: string, text = 'x') => {
    writeFileSync(join(root, name), text)
    return join(root, name)
  }

  const isInFinder = (name: string) => isShownInFinder(run, join(root, name))

  return { root, open, add, isInFinder }
}

test('a link opens as the file it leads to, never by its own name', async () => {
  const { root, open, add } = opener()
  const settings = add('setup.terminal')
  symlinkSync(settings, join(root, 'notes.md'))
  assert.deepEqual(await open('notes.md'), ['-R', settings])
  const plan = add('plan.md')
  symlinkSync(plan, join(root, 'link.terminal'))
  assert.deepEqual(await open('link.terminal'), [plan])
  symlinkSync(settings, join(root, 'mock.html'))
  assert.deepEqual(await open('mock.html'), ['-R', settings])
  symlinkSync(settings, join(root, 'x.md'))
  const lineEnded = add('x.md\n')
  symlinkSync(lineEnded, join(root, 'steps.md'))
  assert.deepEqual(await open('steps.md'), ['-R', lineEnded])
  symlinkSync(join(root, 'gone.md'), join(root, 'dangling.md'))
  assert.equal(await open('dangling.md'), 'it is not on this computer')
})

test('files people read open in their app, scripts and files with no type in the text editor, and the rest in Finder', async () => {
  const { root, open, add } = opener()
  for (const name of [
    'a.md',
    'a.txt',
    'a.ts',
    'a.PNG',
    'a.pdf',
    'a.mov',
    'a.html',
    'a.HTM',
    'a.svg',
    "it's a $(b).json",
    'line\nbreak.md',
  ])
    assert.deepEqual(await open(add(name)), [join(root, name)])
  for (const name of ['a.sh', 'a.py', 'Makefile', '.gitignore', '.env.local'])
    assert.deepEqual(await open(add(name)), ['-t', join(root, name)])
  for (const name of ['a.command', 'a.terminal', 'a.webloc', 'a.jar', 'a.mobileconfig', 'a.docx', 'a.unknown'])
    assert.deepEqual(await open(add(name)), ['-R', join(root, name)])
})

test('a file whose type has no app opens in the text editor', async () => {
  const { open, add } = opener({ hasApp: false })
  const path = add('a.adoc')
  assert.deepEqual(await open(path), [path, '-t', path])
})

test('a file set to open with an app of its own shows in Finder', { skip: process.platform !== 'darwin' }, async () => {
  const { open, add } = opener()
  const path = add('a.html')
  ranHere(['xattr', '-w', 'com.apple.LaunchServices.OpenWith', 'x', path])
  assert.deepEqual(await open(path), ['-R', path])
})

test(
  'a Finder alias shows in Finder whatever its name, and other Finder settings change nothing',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { open, add } = opener()
    const withFinderInfo = (name: string, bytes: string) => {
      const path = add(name)
      const set = ranHere(['xattr', '-wx', 'com.apple.FinderInfo', bytes.padEnd(64, '0'), path])
      assert.equal(set.code, 0)
      return path
    }
    for (const name of ['a.md', 'a.html', 'a.png', 'a.sh', 'Makefile', 'line\nbreak.md'])
      for (const bytes of ['616C69734D41435380', '0000000000000000C1'])
        assert.deepEqual(await open(withFinderInfo(name, bytes)), ['-R', withFinderInfo(name, bytes)])
    for (const bytes of ['616C69734D414353', '00000000000000007F80'])
      assert.deepEqual(await open(withFinderInfo('b.md', bytes)), [withFinderInfo('b.md', bytes)])
  },
)

test(
  'a file whose Finder settings cannot be read shows in Finder',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { open, add } = opener()
    const path = add('a.md')
    chmodSync(path, 0o000)
    assert.deepEqual(await open(path), ['-R', path])
  },
)

test('a folder, a pipe and a program show in Finder, whatever their names', async () => {
  const { root, open, add, isInFinder } = opener()
  mkdirSync(join(root, 'folder.md'))
  assert.deepEqual(await open('folder.md'), ['-R', join(root, 'folder.md')])
  ranHere(['mkfifo', join(root, 'pipe.md')])
  assert.deepEqual(await open('pipe.md'), ['-R', join(root, 'pipe.md')])
  chmodSync(add('run.html'), 0o755)
  assert.deepEqual(await open('run.html'), ['-R', join(root, 'run.html')])
  for (const name of ['folder.md', 'pipe.md', 'run.html']) assert.equal(await isInFinder(name), true)
  add('plan.md')
  for (const name of ['plan.md', 'gone.md']) assert.equal(await isInFinder(name), false)
})
