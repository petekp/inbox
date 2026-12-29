"""Turns a recorded take into the clip the video plays, in public/<video>/takes/, and records it in
src/<video>/takes.json.

    python3 record/cut.py <video> <take> [x y w h] [--mask x,y,w,h[@from-to] ...]
    python3 record/cut.py <video> <take> [--redact FROM=TO ...]

<take> is a name in takes/<video>/, such as side-by-side-terminal.

A VM recording, <take>.mov, is cropped to one app's window and resampled to the video's 60 frames a second. The
window's place on the VM's screen, and where the beat starts in the clip, go in takes.json. x, y, w, h are the app
window's bounds in VM screen points. They default to the bounds drive.py logged, and a take act.py logged needs them.
Each --mask covers a part of the window, in VM screen points, with the color just above it, such as an account picture.
@from-to, in seconds into the clip, limits a mask to that time, such as for a line of text before it scrolls.

A terminal take, <take>.term.jsonl from term.py, becomes the screens and keys TerminalTake draws, as JSON. Each
--redact replaces text the take must not show, such as a path with your user name, with shorter text. The cells it
frees move to the end of the text on that row, before a box's right border, so the columns stay in place. They run in
the order given, so give a longer text before a part of it.
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FPS = 60
# Seconds the clip holds its last frame.
HOLD = 20
# The width of the VM's screen, which a recording holds at 2x.
VM_WIDTH = 1024
RECORDED = 2
# The clip's pixels for each VM screen point. A window as wide as the VM's screen makes a 2620-pixel clip, which the
# video draws at no more than about its own size.
SCALE = 2620 / VM_WIDTH


def even(n):
    return int(n) // 2 * 2


def main():
    args = sys.argv[1:]
    masks = [parse_mask(args[i + 1]) for i, a in enumerate(args) if a == '--mask']
    redactions = [tuple(args[i + 1].split('=', 1)) for i, a in enumerate(args) if a == '--redact']
    args = [a for i, a in enumerate(args)
            if a not in ('--mask', '--redact') and (i == 0 or args[i - 1] not in ('--mask', '--redact'))]
    video, take = args[0], args[1]
    args = args[1:]
    takes = os.path.join(ROOT, 'takes', video)
    clips = os.path.join(ROOT, 'public', video, 'takes')
    index_path = os.path.join(ROOT, 'src', video, 'takes.json')
    os.makedirs(clips, exist_ok=True)
    terminal = os.path.join(takes, take + '.term.jsonl')
    if os.path.exists(terminal):
        info = cut_terminal(terminal, os.path.join(clips, take + '.json'), redactions)
        write_index(index_path, take, {'src': f'{video}/takes/{take}.json', **info})
        return
    sidecar = json.load(open(os.path.join(takes, take + '.json')))
    if sidecar['points'][0] != VM_WIDTH:
        sys.exit(f"cut: the VM's screen was {sidecar['points'][0]} points wide, and SCALE is for {VM_WIDTH}")
    presses_path = os.path.join(takes, take + '.presses.json')
    presses = json.load(open(presses_path)) if os.path.exists(presses_path) else None
    x, y, w, h = (float(v) for v in args[1:5]) if len(args) > 1 else presses['window']

    left, top = round(x * RECORDED), round(y * RECORDED)
    width, height = even(round(w * SCALE)), even(round(h * SCALE))
    movie = os.path.join(takes, take + '.mov')
    filters = [f'crop={even(w * RECORDED)}:{even(h * RECORDED)}:{left}:{top}', f'scale={width}:{height}:flags=lanczos']
    # The recorder writes a frame only when the window changes. Evenly spaced frames let a mask start between two.
    filters.append(f'fps={FPS}')
    for (mx, my, mw, mh), span in masks:
        box = [round((mx - x) * SCALE), round((my - y) * SCALE), round(mw * SCALE), round(mh * SCALE)]
        color = color_at(movie, round((mx + mw / 2) * RECORDED), round(my * RECORDED) - 6, span[0] if span else 0)
        when = f":enable='between(t,{span[0]},{span[1]})'" if span else ''
        filters.append(f'drawbox=x={box[0]}:y={box[1]}:w={box[2]}:h={box[3]}:color=0x{color}:t=fill{when}')
    # The last frame is held to cover the beat.
    filters.append(f'tpad=stop_mode=clone:stop_duration={HOLD}')
    clip = os.path.join(clips, take + '.mp4')
    subprocess.run([
        'ffmpeg', '-v', 'error', '-y', '-i', movie, '-vf', ','.join(filters),
        '-c:v', 'libx264', '-crf', '12', '-preset', 'medium', '-pix_fmt', 'yuv420p',
        '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
        '-movflags', '+faststart', clip,
    ], check=True)

    info = {'src': f'{video}/takes/{take}.mp4', 'width': width, 'height': height, 'window': [x, y, w, h]}
    if presses:
        info['beatStartsAt'] = round(presses['beatStartsAt'], 4)
    write_index(index_path, take, info)
    print(f'{clip}: {width}x{height}')
    if presses:
        report_latency(presses, takes)


def parse_mask(text):
    """x,y,w,h[@from-to] as the box and its span in seconds, or None for the whole clip."""
    box, _, span = text.partition('@')
    return tuple(float(v) for v in box.split(',')), tuple(float(v) for v in span.split('-')) if span else None


def write_index(path, take, info):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    index = json.load(open(path)) if os.path.exists(path) else {}
    index[take] = info
    with open(path, 'w') as f:
        json.dump(index, f, indent=2)
        f.write('\n')


def redact(line, redactions):
    """Replaces each FROM in a captured row with its TO, and puts the cells it frees back before the row's last box
    border, or at its end."""
    for old, new in redactions:
        count = line.count(old)
        if count == 0:
            continue
        if len(new) > len(old):
            sys.exit(f'cut: --redact {old}={new} would widen the row')
        line = line.replace(old, new)
        pad = ' ' * ((len(old) - len(new)) * count)
        border = line.rfind('\u2502')
        line = line[:border] + pad + line[border:] if border > line.rfind(new) else line + pad
    return line


def cut_terminal(log_path, clip, redactions):
    """Gathers term.py's log into one JSON file: the terminal's size, each screen and when it showed, and each key
    and mark, in seconds from the first screen."""
    entries = [json.loads(line) for line in open(log_path)]
    header, events = entries[0], entries[1:]
    screens = [e for e in events if 'lines' in e]
    if not screens:
        sys.exit(f'cut: {log_path} has no screens')
    start = screens[0]['t']
    at = lambda e: round(e['t'] - start, 4)
    out = {
        'cols': header['cols'],
        'rows': header['rows'],
        'screens': [{'t': at(e), 'lines': [redact(l, redactions) for l in e['lines']], 'cursor': e['cursor']}
                    for e in screens],
        'keys': [{'t': at(e), 'key': e['key']} for e in events if 'key' in e],
        'marks': [{'t': at(e), 'mark': e['mark']} for e in events if 'mark' in e],
    }
    with open(clip, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print(f"{clip}: {header['cols']}x{header['rows']} cells, {len(out['screens'])} screens over "
          f"{out['screens'][-1]['t']:.2f} s, {len(out['keys'])} keys")
    return {'kind': 'terminal', 'cols': header['cols'], 'rows': header['rows']}


def color_at(movie, px, py, at):
    """The color of one pixel of the movie at a time in seconds, as RRGGBB."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', movie, '-vf',
                          f"fps={FPS},select='gte(t,{at})',format=rgb24,crop=1:1:{px}:{py}", '-frames:v', '1',
                          '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
    return raw[:3].hex()


def report_latency(presses, takes):
    """Prints how long after each press the window first changed, which the timeline's `lead` should match. The
    recorder writes a frame only on a change, so the first frame after a press is the earliest its result shows."""
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time',
                          '-of', 'csv=p=0', os.path.join(takes, presses['movie'])],
                         capture_output=True, text=True, check=True).stdout
    times = sorted(float(t) for t in out.split())
    start = presses['beatStartsAt']
    for p in presses['presses']:
        changed = next((t for t in times if t > p['sent']), None)
        shown = f'{1000 * (changed - p["sent"]):.0f} ms after it was sent, at {changed - start:.2f} s' if changed else 'never'
        print(f"  {p['at']:6.2f} {p['command']}: first change {shown}")


main()
