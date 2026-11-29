export function pendingCheck(isReady: () => boolean) {
  const giveUpAt = performance.now() + 60_000

  return () => {
    if (isReady()) return false
    if (performance.now() > giveUpAt) throw new Error(`still false after 60 s: ${isReady}`)

    return true
  }
}
