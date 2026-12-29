"""The VM the takes are recorded in, over SSH: its recorder, its hand and its clock.

VM names the tart VM, inbox-ui by default. VM_HOST names its SSH address, admin@<ip> by default from `tart ip`. VM_KEY
names an SSH key file the VM accepts, when your own is not one. VM_JUMP names the Mac the VM runs on, as SSH names it,
when that is not this one. The VM keeps hand.js and the built recorder in
VM_FOLDER, readme-video by default. Its sshd needs the Screen Recording permission, for
/usr/libexec/sshd-keygen-wrapper.

VM_VNC names the VM's VNC server, as host:port:password. The Herdr app takes no click that hand.js posts, so its takes
send clicks there. That needs the vncdotool package: run the script with `uv run --with vncdotool`.

APP_INPUT names a command that clicks in the Claude app, as "<command> click <x> <y>", such as claude-app-input with its
--guest and --session. The app there is signed in, so its clicks go through a command that refuses any other session.
APP_INPUT_DELAY is how long that command takes to press, in seconds.
"""
import os
import shlex
import subprocess
import time

VM = os.environ.get('VM', 'inbox-ui')
FOLDER = os.environ.get('VM_FOLDER', 'readme-video')


def ssh_options():
    key, jump = os.environ.get('VM_KEY'), os.environ.get('VM_JUMP')
    return ['-o', 'BatchMode=yes', *(['-i', key, '-o', 'IdentitiesOnly=yes'] if key else []),
            *(['-J', jump] if jump else [])]


def host():
    if os.environ.get('VM_HOST'):
        return os.environ['VM_HOST']
    ip = subprocess.run(['tart', 'ip', VM], capture_output=True, text=True, check=True).stdout.strip()
    return f'admin@{ip}'


def run(address, command):
    return subprocess.run(['ssh', *ssh_options(), address, command], capture_output=True, text=True, check=True).stdout


def fetch(address, name, folder):
    """Copies one file from the VM's folder into a folder here."""
    subprocess.run(['scp', '-q', *ssh_options(), f'{address}:{FOLDER}/{name}', folder], check=True)


class Recorder:
    """The recorder in the VM, on its whole screen. It records inside the VM, so nothing on this Mac's screen shows."""

    def __init__(self, address, name):
        self.address, self.name = address, name
        self.process = subprocess.Popen(
            ['ssh', *ssh_options(), address, f'cd {FOLDER} && exec ./record --display {name}.mov'],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        print(self.process.stdout.readline().strip(), flush=True)

    def stop(self, folder):
        run(self.address, f"pkill -INT -f 'record --display {self.name}.mov'")
        print(self.process.communicate()[0].strip(), flush=True)
        for suffix in ('.mov', '.json'):
            fetch(self.address, self.name + suffix, folder)
        run(self.address, f'rm {FOLDER}/{self.name}.mov {FOLDER}/{self.name}.json')


class Hand:
    """hand.js in the VM. Each command returns when the VM performed it, on the VM's clock."""

    def __init__(self, address):
        self.process = subprocess.Popen(
            ['ssh', *ssh_options(), address, f'osascript -l JavaScript {FOLDER}/hand.js'],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self.offset = None

    def send(self, command):
        self.process.stdin.write(command + '\n')
        self.process.stdin.flush()
        ack = self.process.stdout.readline().strip()
        status, _, rest = ack.partition(' ')
        if status != 'ok':
            raise SystemExit(f'hand: {command}: {ack}')
        return float(rest.split(' ', 1)[0])

    def read_clock(self):
        """Learns how far the VM's clock is from time.monotonic(), from the quickest of 20 replies."""
        best = None
        for _ in range(20):
            before = time.monotonic()
            there = self.send('clock')
            after = time.monotonic()
            if best is None or after - before < best[0]:
                best = (after - before, there - (before + after) / 2)
        self.offset = best[1]
        print(f'VM clock read to within {1000 * best[0] / 2:.1f} ms', flush=True)

    def close(self):
        self.process.stdin.close()
        self.process.wait()


class VncHand:
    """The mouse, over VNC. It sends screen points, and answers with the VM's clock as each press went out."""

    def __init__(self, hand, scale=2):
        from vncdotool import api
        address, port, password = os.environ['VM_VNC'].split(':')
        self.api, self.scale = api, scale
        self.client = api.connect(f'{address}::{port}', password=password)
        self.client.timeout = 20
        if hand.offset is None:
            hand.read_clock()
        self.offset = hand.offset

    def send(self, command):
        verb, x, y = command.split(' ')
        self.client.mouseMove(round(float(x) * self.scale), round(float(y) * self.scale))
        if verb == 'click':
            time.sleep(0.12)
            self.client.mouseDown(1)
            at = time.monotonic() + self.offset
            time.sleep(0.06)
            self.client.mouseUp(1)
            return at
        return time.monotonic() + self.offset

    def close(self):
        self.client.disconnect()
        self.api.shutdown()


class AppInput:
    """Clicks through APP_INPUT, for the Claude app. Each click checks the open session first and watches it after, so
    clicks run beside each other, and one starts `delay` before it is due."""

    def __init__(self):
        self.command = shlex.split(os.environ['APP_INPUT'])
        self.delay = float(os.environ.get('APP_INPUT_DELAY', '0.8'))
        self.clicks = []

    def click(self, x, y):
        self.clicks.append(subprocess.Popen([*self.command, 'click', str(x), str(y)], stdout=subprocess.PIPE,
                                            stderr=subprocess.STDOUT, text=True))

    def close(self):
        """Waits for every click, prints what each said, and stops when one was refused."""
        failed = False
        for process in self.clicks:
            print(process.communicate()[0].strip(), flush=True)
            failed = failed or process.returncode != 0
        if failed:
            raise SystemExit('guest: a click was refused or could not be confirmed, so this take is no good')
