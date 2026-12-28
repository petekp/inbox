"""Records one take of a beat in the VM. It starts the recorder there, sends each of the beat's clicks into the VM at
the time the video's timeline gives it, and logs them on the recorder's clock, which is the VM's.

    python3 record/drive.py <video> <beat> [look] [cut]

<beat> is a beat's id in the video's timeline, such as side-by-side. A beat that shows several apps takes the app's
look, such as terminal. Before a take, set the app up in the VM in the state the beat starts from. For the launch
video's side-by-side beat, that is the inbox docked, in the demo, on Asks with the first question open. The Claude app's
look, desktop, clicks through APP_INPUT, which guest.py describes. The take
is saved to takes/<video>/<beat>-<look>.mov, or takes/<video>/<beat>.mov, with the recorder's sidecar and the click
log beside it. cut.py turns it into the clip the video plays.

guest.py names the settings that choose the VM.
"""
import json
import os
import subprocess
import sys
import time

import guest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
# Seconds recorded before the beat's first frame and after its last.
LEAD, TAIL = 2.0, 1.0
# How long before each click the pointer moves onto its target, so the target's hover state is in the take when the
# pointer the video draws arrives.
HOVER_LEAD = 0.3
# How long hand.js takes over a click, from the move to the button coming up.
CLICK_LENGTH = 0.13
# After a click, the pointer moves one point away and back at these times, in seconds, as a hand does. With a still
# pointer, Claude Code draws a pane's result only at the next input event.
JITTER = (0.05, 0.15)


def front_window(host):
    """The front app's name and its first window's bounds in VM screen points: x, y, w, h."""
    script = ('const p = Application("System Events").processes.whose({frontmost: true})[0]; '
              'const w = p.windows[0]; JSON.stringify([p.name(), ...w.position(), ...w.size()])')
    app, *bounds = json.loads(guest.run(host, f"osascript -l JavaScript -e '{script}'"))
    return app, bounds


def beat_states(video, beat_id, look, cut):
    """One beat's states, for one look when the beat shows several, from the timeline the video is rendered from."""
    subprocess.run(['node', 'scripts/check.mjs', video], cwd=ROOT, capture_output=True, check=True)
    code = (
        "import { TIMELINES } from './out/videos.mjs'\n"
        f"const beat = TIMELINES[{json.dumps(video)}].timeline({json.dumps(cut)}).find(b => b.id === {json.dumps(beat_id)})\n"
        f"const states = Array.isArray(beat.states) ? beat.states : beat.states[{json.dumps(look)}]\n"
        "console.log(JSON.stringify({ length: beat.length, states }))"
    )
    out = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT, capture_output=True, text=True,
                         check=True).stdout
    return json.loads(out)


def main():
    video, beat_id, look, cut = (sys.argv[1:] + [None, None])[:4]
    cut = cut or video
    beat = beat_states(video, beat_id, look, cut)
    clicks = [s for s in beat['states'] if s.get('click') or s.get('move')]

    host = guest.host()
    app, bounds = front_window(host)
    print(f'{app} window at {bounds}', flush=True)
    takes = os.path.join(ROOT, 'takes', video)
    os.makedirs(takes, exist_ok=True)
    name = f'{beat_id}-{look}' if look else beat_id
    recorder = guest.Recorder(host, name)
    hand = guest.Hand(host)
    hand.read_clock()
    app_input = guest.AppInput() if look == 'desktop' else None
    log = []

    try:
        start = time.monotonic() + LEAD
        for s in clicks:
            if s.get('move'):
                x, y = s['move']
                time.sleep(max(0.0, start + s['at'] - time.monotonic()))
                hand.send(f'move {x} {y}')
                continue
            x, y = s['click']
            # The click goes this much early, so its result shows at the state's time.
            due = start + s['at'] - s.get('lead', 0)
            if app_input:
                time.sleep(max(0.0, due - app_input.delay - time.monotonic()))
                app_input.click(x, y)
                planned = due + hand.offset
                log.append({'at': s['at'], 'command': f'click {x} {y}', 'due': planned, 'sent': planned})
                continue
            time.sleep(max(0.0, due - HOVER_LEAD - time.monotonic()))
            hand.send(f'move {x} {y}')
            time.sleep(max(0.0, due - time.monotonic()))
            command = f'click {x} {y}'
            # hand.js replies as the button comes up, CLICK_LENGTH after it moves.
            sent = hand.send(command) - CLICK_LENGTH
            clicked = time.monotonic()
            for wait, to_x in zip(JITTER, (x + 1, x)):
                time.sleep(max(0.0, clicked + wait - time.monotonic()))
                hand.send(f'move {to_x} {y}')
            log.append({'at': s['at'], 'command': command, 'due': due + hand.offset, 'sent': sent})
            print(f"  {s['at']:6.2f} {command}  late {1000 * (sent - due - hand.offset):.0f} ms", flush=True)
        time.sleep(max(0.0, start + beat['length'] + TAIL - time.monotonic()))
    finally:
        recorder.stop(takes)
        hand.close()
    if app_input:
        app_input.close()

    sidecar = json.load(open(os.path.join(takes, name + '.json')))
    first = sidecar['firstFrameHostTime']
    record = {
        'video': video,
        'beat': beat_id,
        'look': look,
        'cut': cut,
        'movie': name + '.mov',
        'app': app,
        # The app window's bounds in VM screen points: x, y, w, h.
        'window': bounds,
        # Seconds into the movie where the beat's first frame falls.
        'beatStartsAt': start + hand.offset - first,
        'presses': [{**p, 'due': p['due'] - first, 'sent': p['sent'] - first} for p in log],
    }
    json.dump(record, open(os.path.join(takes, name + '.presses.json'), 'w'), indent=1)
    print(f"beat starts {record['beatStartsAt']:.3f} s into {name}.mov")


main()
