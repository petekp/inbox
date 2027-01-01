"""Capture one settled Claude demo pane from a dedicated macOS test VM."""
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import signal
import socket
import subprocess
import sys
import time
from contextlib import contextmanager

from vncdotool import api

env = os.environ
session = env['STUDIO_SESSION']
if not re.fullmatch(r'local_[a-f0-9-]{36}', session):
    raise ValueError('Expected a local test session')
guest = env['STUDIO_GUEST']
guard = [env['STUDIO_INPUT'], '--guest', guest, '--session', session]
ssh = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12', *shlex.split(env.get('STUDIO_SSH_OPTIONS', '')), *shlex.split(guest)]
job = secrets.token_hex(16)
folder = Path(sys.argv[1])
plugin = env['STUDIO_PLUGIN']
if not re.fullmatch(r'/Users/[a-zA-Z0-9_-]+/[a-zA-Z0-9._/-]+', plugin) or '..' in plugin or not plugin.endswith(('/inbox', '/inbox-rel')):
    raise ValueError('Expected a dedicated test plugin ending in /inbox')


def remote(command, data=b'', timeout=30):
    return subprocess.run([*ssh, command], input=data, capture_output=True, check=True, timeout=timeout).stdout.decode().strip()


def guarded(action):
    for attempt in range(2 if action == 'open' else 1):
        result = subprocess.run([*guard, action], capture_output=True, timeout=60)
        if result.returncode == 0:
            return
        if result.returncode == 3:
            print('Session changed. Stop and inspect the VM.', file=sys.stderr)
            raise SystemExit(3)
        if result.returncode != 1:
            break
        time.sleep(1)
    raise RuntimeError('The session guard could not confirm the test session. Stop and check the VM.')


def instrument(cli):
    if not re.fullmatch(r'[a-f0-9-]{36}', cli):
        raise ValueError('Invalid demo engine session')
    entry = folder / 'hooks/register.tsx'
    source = entry.read_text()

    def replace_once(anchor, code):
        nonlocal source
        if source.count(anchor) != 1:
            raise ValueError('Update the desktop preview entry point')
        source = source.replace(anchor, code)

    replace_once('export const register: Register = on => {', '''let frameSent = false
export const register: Register = on => {''')
    replace_once("""    await ensureOn(modOf($))

    return next(e)""", f"""    await ensureOn(modOf($))
    const result = await next(e)
    if (await $.session.id() === '{cli}') {{
      const m = modOf($)
      await m.atoms.demo.update(() => null)
      await inboxCommand(m, {{args:'demo recording', origin:{{kind:'composer'}}}} as any)
    }}
    return result""")
    replace_once('async ($, e) => paneTree(modOf($), e, $.ui.resolve(e))', f"""async ($, e) => {{
    const m = modOf($)
    const tree = await paneTree(m, e, $.ui.resolve(e))
    if (!frameSent && e.surface === 'desktop' && await $.session.id() === '{cli}' &&
        await m.atoms.demoRecording.read() && (await m.atoms.ui.read()).tab === 'needsYou') {{
      frameSent = true
      await $.fs.write($.plugin.root + '.studio-{job}/frame', '{job}')
    }}
    return tree
  }}""")
    entry.write_text(source)


@contextmanager
def screen():
    address = re.search(r'vnc://:([^@]+)@127\.0\.0\.1:(\d+)', Path(env['STUDIO_VNC_LOG']).read_text())
    if not address:
        raise RuntimeError('No guest display')
    tunnel = None
    port = int(address[2])
    try:
        if env.get('STUDIO_JUMP'):
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                local = sock.getsockname()[1]
            tunnel = subprocess.Popen(['ssh', '-N', '-o', 'ExitOnForwardFailure=yes', '-L',
                                       f'127.0.0.1:{local}:127.0.0.1:{port}', env['STUDIO_JUMP']])
            time.sleep(.7)
            if tunnel.poll() is not None:
                raise RuntimeError('Could not connect to the VM display')
            port = local

        def grab(bounds, size):
            client = api.connect(f'127.0.0.1::{port}', password=address[1], timeout=10)
            try:
                client.refreshScreen()
                image = client.screen
                if list(image.size) != size:
                    raise RuntimeError('The VM display size changed')
                return image.crop(bounds).convert('RGB')
            finally:
                client.disconnect()

        yield grab
    finally:
        api.shutdown()
        if tunnel:
            tunnel.terminate()
            tunnel.wait()


def capture(tmp):
    probe = f'test "$(cat {tmp}/frame)" = {job} && {tmp}/pane {session}'
    previous = None
    with screen() as grab:
        for _ in range(18):
            time.sleep(.5)
            try:
                info = json.loads(remote(probe))
            except subprocess.CalledProcessError:
                continue
            picture = grab(info['bounds'], info['screen'])
            pixels = (info, picture.tobytes())
            if previous == pixels and json.loads(remote(probe)) == info:
                guarded('check')
                picture.save(folder / 'pane.png')
                (folder / 'frame.json').write_text(json.dumps(info))
                return
            previous = pixels
    raise RuntimeError('No stable Asks pane from this build. Check the guest and test session.')


def run():
    guarded('open')
    metadata = remote(f'''set -e
test "$(sysctl -n kern.hv_vmm_present)" = 1
test "$(defaults read -g AppleInterfaceStyle)" = Dark
test -d {plugin}/hooks
test "$(cd {plugin} && pwd -P)" = {plugin}
test "$(plutil -extract name raw {plugin}/.claude-plugin/plugin.json)" = inbox
file=$(find "$HOME/Library/Application Support/Claude/claude-code-sessions" -name "{session}.json")
plutil -extract cliSessionId raw "$file"''')
    instrument(metadata)
    tmp = plugin + '.studio-' + job
    archive = subprocess.check_output(['tar', '-czf', '-', 'hooks', 'core', '.claude-plugin/plugin.json'],
                                      env={**env, 'COPYFILE_DISABLE': '1'}, cwd=folder)
    remote(f'umask 077; mkdir {tmp}')
    try:
        remote(f'mkdir {tmp}/build && tar -xzf - -C {tmp}/build', archive)
        remote(f'cd {tmp} && cat > Pane.swift && swiftc Pane.swift -o pane', Path(__file__).with_name('Pane.swift').read_bytes())
        guarded('check')
        remote(f'''set -e
cp -Rn {plugin} {tmp}/backup
diff -qr {plugin} {tmp}/backup
kill -TERM "$(pgrep -x Claude)"
for i in {{1..50}}; do pgrep -x Claude >/dev/null || break; sleep .1; done
if pgrep -x Claude >/dev/null; then exit 1; fi
mv {plugin} {tmp}/original
mv {tmp}/build {plugin}''')
        guarded('open')
        capture(tmp)
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        remote(f'''set -e
if test -d {tmp}/original; then
  if test -d {plugin}; then
    grep -q '{job}' {plugin}/hooks/register.tsx || exit 1
    mv {plugin} {tmp}/tested
  fi
  mv {tmp}/original {plugin}
  diff -qr {tmp}/backup {plugin}
fi
rm -rf {tmp}''')


def stop(signum, frame):
    raise SystemExit(1)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, stop)
    run()
