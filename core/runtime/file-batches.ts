const FILE_BATCH_SIZE = 8

/** Keeps folder scans in listing order without opening an entire directory of files at once. */
export async function mapFiles<T, U>(files: readonly T[], read: (file: T) => Promise<U>): Promise<U[]> {
  const result: U[] = []
  for (let i = 0; i < files.length; i += FILE_BATCH_SIZE) {
    result.push(...(await Promise.all(files.slice(i, i + FILE_BATCH_SIZE).map(read))))
  }

  return result
}
