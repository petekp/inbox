/**
 * What the queue does outside itself: the clock, a random number for press ids, writing a new file (null when it
 * worked, why not when it was not written, or `unsure` with why when the machine gave no answer and the file may still
 * land), whether a file is gone (null when the machine gave no answer), taking a press file back (false when a host
 * already has it), and waking the host on the session's terminal.
 */
export type QueueIo = {
  now(): number
  random(): number
  write(path: string, text: string): Promise<string | null | { unsure: string }>
  isGone(path: string): Promise<boolean | null>
  claim(path: string): Promise<boolean>
  wake(terminal: string, pressId: string): Promise<void>
}

/** Where a press file goes when the look takes it back: a name no host lists, since hosts read only `.json` names. */
export const claimedPath = (path: string) => `${path}.withdrawn`
