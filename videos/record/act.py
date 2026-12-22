"""Sends hand commands into the VM during a long take, and logs each on the recorder's clock.

    python3 record/act.py <video> <take> --record                  starts recording the take in the VM
    python3 record/act.py <video> <take> <command> [<command> ...]
    python3 record/act.py <video> <take> --mark <name>             logs a named moment, such as the end of a turn
    python3 record/act.py <video> <take> --stop                    stops the recording and copies it here

Each command is one hand.js command, such as "key b" or "type Rename chargeCard", or "wait <seconds>". The log is
takes/<video>/<take>.acts.jsonl, one line per command, with the VM's clock as hand.js finished it.

guest.py names the settings that choose the VM.
"""
import json
import os
import sys
import time

import guest

HERE = os.path.dirname(os.path.abspath(__file__))
TAKES = os.path.join(os.path.dirname(HERE), 'takes')


def is_mouse(command):
    return command.startswith(('click ', 'move '))


def main():
    video, take, *commands = sys.argv[1:]
    folder = os.path.join(TAKES, video)
    os.makedirs(folder, exist_ok=True)
    address = guest.host()
    movie = f'{take}.mov'
    if commands == ['--record']:
        # A new recording starts a new log.
        open(os.path.join(folder, f'{take}.acts.jsonl'), 'w').close()
        log = guest.run(address, f'cd {guest.FOLDER} && (nohup ./record --display {movie} > {take}.log 2>&1 &) ; '
                                 f'sleep 1.5; cat {take}.log')
        if not log.startswith('recording'):
            raise SystemExit(f'nothing is recording: {log}')
        print(log, end='')
        return
    if commands == ['--stop']:
        # The recorder may have failed already, so there may be nothing left to stop.
        guest.run(address, f"pkill -INT -f '[r]ecord --display {movie}' || true")
        print(guest.run(address, f'cd {guest.FOLDER} && while pgrep -qf "[r]ecord --display {movie}"; do sleep 0.2; done; '
                                 f'cat {take}.log'), end='')
        for name in (movie, f'{take}.json'):
            guest.fetch(address, name, folder)
        guest.run(address, f'cd {guest.FOLDER} && rm {movie} {take}.json {take}.log')
        return

    log = open(os.path.join(folder, f'{take}.acts.jsonl'), 'a')
    hand = guest.Hand(address)
    mouse = guest.VncHand(hand) if os.environ.get('VM_VNC') and any(is_mouse(c) for c in commands) else hand
    if commands[:1] == ['--mark']:
        log.write(json.dumps({'mark': commands[1], 'at': hand.send('clock')}) + '\n')
        hand.close()
        return
    for command in commands:
        if command.startswith('wait '):
            time.sleep(float(command.split(' ')[1]))
            continue
        at = (mouse if is_mouse(command) else hand).send(command)
        log.write(json.dumps({'command': command, 'at': at}) + '\n')
        log.flush()
        print(command)
        if command.startswith(('key ctrl+', 'key cmd+')):
            time.sleep(0.25)
    if mouse is not hand:
        mouse.close()
    hand.close()


main()
