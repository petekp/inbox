import { open } from 'node:fs/promises'

/** The last `maxBytes` of agy's transcript, and whether that cut its start, so its first line may be partial. */
export async function transcriptTail(path: string, maxBytes: number): Promise<{ text: string; isTail: boolean }> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - maxBytes)
    const buffer = Buffer.alloc(size - start)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, start)

    return { text: buffer.subarray(0, bytesRead).toString('utf8'), isTail: start > 0 }
  } finally {
    await file.close()
  }
}
