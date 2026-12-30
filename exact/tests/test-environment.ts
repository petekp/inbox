import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'exact-tests-state-'))
process.env.INBOX_RUNTIME_ROOT = mkdtempSync(join(tmpdir(), 'exact-tests-runtime-'))
process.env.PATH = `${join(import.meta.dir, 'blocked-hc')}:${process.env.PATH ?? '/usr/bin:/bin'}`
