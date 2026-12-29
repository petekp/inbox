export const overlays = new Map<string, Record<string, unknown>>()
let opened = 0

export const overlayCalls = {
  openOverlay({ props }: { props: Record<string, unknown> }) {
    opened += 1
    overlays.set(`overlay ${opened}`, props)

    return `overlay ${opened}`
  },
  closeOverlay(id: string) {
    overlays.delete(id)

    return null
  },
}
