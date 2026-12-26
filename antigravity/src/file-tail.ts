import { open } from 'node:fs/promises'

/** The last `maxBytes` of a file. `isCut` says that it starts partway through the file, so its first line may be cut. */
export async function readTail(path: string, maxBytes: number): Promise<{ text: string; isCut: boolean }> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - maxBytes)
    const buffer = Buffer.alloc(size - start)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, start)

    return { text: buffer.subarray(0, bytesRead).toString('utf8'), isCut: start > 0 }
  } finally {
    await file.close()
  }
}
