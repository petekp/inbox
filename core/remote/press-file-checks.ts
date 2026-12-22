/** Whether a file call failed because its file or folder is not there, rather than because it could not be read. */
export const isMissingFile = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT'

/** The largest press file a host reads. The look's press files are well under 1 KiB. */
const PRESS_FILE_LIMIT_BYTES = 64 * 1024

/** Why a host does not read the file `stat` describes as a press, or null when it may. */
export function pressFileProblem(info: { isFile(): boolean; size: number }): string | null {
  if (!info.isFile()) return 'not a file'

  return info.size > PRESS_FILE_LIMIT_BYTES ? `over ${PRESS_FILE_LIMIT_BYTES} bytes` : null
}
