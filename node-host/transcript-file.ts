import { open } from 'node:fs/promises'

export type TranscriptBytes = { buf: Buffer; start: number }

/** The last `bytes` before `end` of a plain file, and the offset they start at. */
export async function plainBytesBefore(path: string, bytes: number, end = Infinity): Promise<TranscriptBytes> {
  const file = await open(path, 'r')
  try {
    const stop = Math.min(end, (await file.stat()).size)
    const start = Math.max(0, stop - bytes)
    const buf = Buffer.alloc(stop - start)
    const { bytesRead } = await file.read(buf, 0, buf.length, start)

    return { buf: buf.subarray(0, bytesRead), start }
  } finally {
    await file.close()
  }
}

/** A nonzero offset may start inside a JSON line. Null means the entire window belongs to that line. */
export function transcriptText({ buf, start }: TranscriptBytes): string | null {
  if (start === 0) return buf.toString('utf8')
  const newline = buf.indexOf('\n')

  return newline < 0 ? null : buf.toString('utf8', newline + 1)
}
