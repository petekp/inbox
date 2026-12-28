/**
 * A shell command whose output stays the same on one machine and differs on another. A Mac's host name changes with its
 * network, so a Mac gives a checksum of its hardware id, and Linux one of its host name. On Linux it adds the set of
 * process ids a process sees, which is a container's own.
 */
export const MACHINE_LOOKUP =
  '{ /usr/sbin/ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | grep IOPlatformUUID || uname -n; } | cksum; readlink /proc/self/ns/pid || true'

/** The machine `MACHINE_LOOKUP` printed, or null when it printed nothing. */
export const machineOf = (stdout: string): string | null => stdout.trim().split(/\s+/).join(' ') || null
