#!/usr/bin/env python3
"""Sends a fuzz plan's person events to the Herdr app in a guest, on the clock the guest's vm-guest.mjs keeps.

Runs on the VM's host with vncdotool. It starts vm-guest.mjs in the guest over SSH, waits for READY, clicks each
--prime point to give the panel focus, then sends GO and each person event at --lead plus its plan time. Each person
event needs an --act: key:<vncdotool key> or click:<x>,<y> in Herdr shot pixels, or skip. The guest's own Screen
Sharing takes clicks at shot pixels plus 50 in y, since the Herdr window sits at screen point 0,25 at 2x.
It prints the guest's output and writes each event's send time, in ms from GO, to --out.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import time

from vncdotool import api

WINDOW_TOP_PX = 50
AWAY = (1200, 600)


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("plan", help="the plan file on this machine")
    p.add_argument("--guest", required=True, help="the guest's address")
    p.add_argument("--guest-plan", required=True, help="the same plan's path in the guest")
    p.add_argument("--guest-script", default="vr/vm-guest.mjs", help="vm-guest.mjs's path in the guest")
    p.add_argument("--node", default=".local/node/bin/node")
    p.add_argument("--hc", default=".local/bin/hc")
    p.add_argument("--session", required=True)
    p.add_argument("--terminal", required=True)
    p.add_argument("--shots", required=True, help="the guest folder for shots and the guest's log")
    p.add_argument("--act", action="append", default=[], help="<event index>=key:<key> | click:<x>,<y> | skip")
    p.add_argument("--prime", action="append", default=[], help="<x>,<y> of inert panel space, clicked before GO")
    p.add_argument("--lead", type=int, default=600)
    p.add_argument("--rest", type=int, default=2500)
    p.add_argument("--from-press", type=int, default=None)
    p.add_argument("--every", type=int, default=None, help="ms between the guest's shots, which still run one at a time")
    p.add_argument("--settle-s", type=float, default=12.0, help="wait after connecting, while Screen Sharing takes the keys")
    p.add_argument("--out", required=True)
    return p.parse_args()


def point(text):
    x, y = text.split(",")
    return int(x), int(y) + WINDOW_TOP_PX


def acts_of(args, plan):
    given = dict(a.split("=", 1) for a in args.act)
    acts = []
    for step in plan["steps"]:
        if step["by"] != "person":
            continue
        act = given.get(str(step["i"]))
        if act is None:
            sys.exit(f"event {step['i']} ({step['target']}) needs an --act")
        acts.append((step, act))
    return acts


def guest_command(args):
    label = f"{args.hc} label {args.terminal} inbox.session={args.session} >/dev/null && "
    cmd = [args.node, args.guest_script, args.guest_plan, "--session", args.session, "--terminal", args.terminal,
           "--shots", args.shots, "--lead", str(args.lead), "--rest", str(args.rest)]
    if args.from_press is not None:
        cmd += ["--from-press", str(args.from_press)]
    if args.every is not None:
        cmd += ["--every", str(args.every)]
    return label + " ".join(cmd)


def start_guest(args):
    askpass = tempfile.NamedTemporaryFile("w", suffix=".sh", delete=False)
    askpass.write("#!/bin/sh\necho admin\n")
    askpass.close()
    os.chmod(askpass.name, 0o700)
    env = {**os.environ, "SSH_ASKPASS": askpass.name, "SSH_ASKPASS_REQUIRE": "force", "DISPLAY": "none"}
    ssh = ["ssh", "-o", "StrictHostKeyChecking=no", "-o", "PubkeyAuthentication=no", f"admin@{args.guest}", guest_command(args)]
    return subprocess.Popen(ssh, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env, bufsize=1)


def click(vnc, xy):
    vnc.mouseMove(*AWAY)
    time.sleep(0.2)
    vnc.mouseMove(*xy)
    time.sleep(0.3)
    vnc.mouseDown(1)
    time.sleep(0.08)
    vnc.mouseUp(1)


def wait_until(t0, ms):
    while True:
        left = t0 + ms / 1000 - time.perf_counter()
        if left <= 0:
            return
        time.sleep(left - 0.002 if left > 0.004 else 0)


def main():
    args = parse_args()
    with open(args.plan) as f:
        plan = json.load(f)
    acts = acts_of(args, plan)
    vnc = api.connect(args.guest, username="admin", password="admin")
    time.sleep(args.settle_s)
    guest = start_guest(args)
    line = guest.stdout.readline().strip()
    if line != "READY":
        sys.exit(f"the guest said {line!r}, not READY")
    for p in args.prime:
        click(vnc, point(p))
        time.sleep(0.3)
    time.sleep(1.0)
    first_click = next((act for _, act in acts if act.startswith("click:")), None)
    if first_click:
        vnc.mouseMove(*point(first_click[6:]))
    guest.stdin.write("GO\n")
    guest.stdin.flush()
    t0 = time.perf_counter()
    sent = []
    for step, act in acts:
        wait_until(t0, args.lead + step["at"])
        start = (time.perf_counter() - t0) * 1000
        if act.startswith("key:"):
            vnc.keyPress(act[4:])
        elif act.startswith("click:"):
            vnc.mouseMove(*point(act[6:]))
            vnc.mouseDown(1)
            vnc.mouseUp(1)
        end = (time.perf_counter() - t0) * 1000
        sent.append({"i": step["i"], "act": act, "due": args.lead + step["at"], "sentAt": round(start, 1), "doneAt": round(end, 1)})
    out = guest.stdout.read()
    guest.wait()
    vnc.mouseMove(*AWAY)
    vnc.disconnect()
    with open(args.out, "w") as f:
        json.dump({"plan": plan["name"], "session": args.session, "sent": sent, "guest": out}, f, indent=2)
    print(out, end="")
    print(json.dumps(sent))


if __name__ == "__main__":
    main()
