import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { glabHostsIn } from '../../core/domain/glab-hosts'
import { ranHere, tempDir } from './helpers'

test("glab's hosts are read from its config with a port, quotes or a comment after them, and no other value is printed", async () => {
  const folder = tempDir()
  writeFileSync(
    join(folder, 'config.yml'),
    [
      'editor: # none',
      'hosts: # by address',
      '    gitlab.com:',
      '        token: made-up-value',
      '    one.example.org:8443:',
      '        token: "made-up-value:"',
      '        ssh_host: ssh.example.org # over the VPN',
      '    two.example.org: # made-up-value',
      '        api_host: made-up-value:8443',
      '    "three.example.org:8443": # work',
      'aliases:',
      '    four.example.org:',
    ].join('\n'),
  )
  let printed = ''
  const known = await glabHostsIn(async args => {
    const r = ranHere([
      'env',
      '-u',
      'GITLAB_HOST',
      '-u',
      'GITLAB_URI',
      '-u',
      'GL_HOST',
      `GLAB_CONFIG_DIR=${folder}`,
      ...args,
    ])
    printed = r.stdout
    return r
  }, folder)

  assert.deepEqual([...known.hosts], ['gitlab.com', 'one.example.org', 'two.example.org', 'three.example.org'])
  assert.deepEqual([...known.ssh], [['ssh.example.org', 'one.example.org']])
  assert.doesNotMatch(printed, /made-up-value/)
})
