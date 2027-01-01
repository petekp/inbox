import { utf8Bytes } from '../domain/utf8-bytes'

/** The most a published file may hold, since Herdr's `readTextFile` reads at most 1 MiB. */
export const PUBLISH_LIMIT_BYTES = 1024 * 1024

/** Whether `text` is too long for Herdr to read as one file. */
export const isOverPublishLimit = (text: string) =>
  text.length * 3 > PUBLISH_LIMIT_BYTES && utf8Bytes(text) > PUBLISH_LIMIT_BYTES
