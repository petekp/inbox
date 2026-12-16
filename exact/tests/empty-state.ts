import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'exact-tests-state-'))
