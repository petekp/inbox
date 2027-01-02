# Sharing a Mac

On a Mac that several sessions share, run one heavy job at a time, and boot the `inbox-ui` VM through the same script, `scripts/inbox-slot`. `check.sh` does not take the slot itself, so CI and other contributors run it unchanged.

## Run a heavy job

`./scripts/inbox-slot run -- ./scripts/check.sh` waits for the slot, runs the command and releases the slot when the command exits.

Jobs that wait get the slot in the order they asked. A waiting job loses its place when it is killed or suspended, or when it leaves a free slot for about 30 seconds. A checkout whose copy of the script is from before the queue still excludes the others, but it can go before jobs that wait.

A job that waits for the slot prints the holder's terminal or PID, what it holds the slot for, how long it has held it, and how many jobs wait before this one. It prints one more line each time the holder or that number changes. When the holder is the waiting job's own terminal, the message says so. For a hold made by `take`, it names `./scripts/inbox-slot release`. For a hold made by `run`, it says the slot frees when that command exits.

`./scripts/inbox-slot status` shows who holds the slot, by terminal or PID, and the jobs that wait, in order.

## Boot the VM

Boot the `inbox-ui` VM with `./scripts/inbox-slot vm start --holder <label>`, where the label says who holds it, such as a terminal name. Never boot with a bare `tart run`. The command runs the vm-slot script's `take`, which boots the VM on a Mac with a free place, and passes `--on <mac>` and `--no-wait` through. Run it from your own Mac, never inside ssh to the M2, since vm-slot cannot reach the M4 Max from there.

The VM has its own place, so `check.sh` and the VM do not wait on each other. vm-slot holds a VM for 2 hours unless it is renewed. Its `status` shows who holds each VM, with its label.

The VM boots with no window, and its log, `vm-slot-inbox-ui.log` in the fleet state folder on that Mac, holds the VNC address. A person signs in through VNC or Screen Sharing.

`./scripts/inbox-slot vm stop --holder <label>` runs the vm-slot script's `stop`, which shuts the guest down.
