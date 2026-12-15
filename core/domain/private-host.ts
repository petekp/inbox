import { isLoopbackLink } from './other-machine'

/** The four numbers of an IPv4 address as the URL parser writes it, or null when `host` is not one. */
function ipv4Of(host: string): number[] | null {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)

  return parts ? parts.slice(1).map(Number) : null
}

/** Whether an IPv4 address is loopback, link-local, private (RFC 1918) or in 100.64.0.0/10, where Tailscale puts its machines. */
function isPrivateIpv4([a = 0, b = 0]: readonly number[]): boolean {
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

/**
 * Whether an IPv6 address, as the URL parser writes it, is loopback, unique local (fc00::/7, where Tailscale puts its
 * machines) or link-local (fe80::/10).
 */
function isPrivateIpv6(address: string): boolean {
  return address === '::1' || /^f[cd][\da-f]{2}:/.test(address) || /^fe[89ab][\da-f]:/.test(address)
}

/**
 * Whether `host`, a URL's hostname, is this computer or a private network's, such as a Tailscale machine, where http is
 * expected. An address counts by its whole value, and a name by having one label or a private suffix.
 */
function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase()
  if (name.startsWith('[')) return isPrivateIpv6(name.slice(1, -1))
  const ipv4 = ipv4Of(name)
  if (ipv4) return isPrivateIpv4(ipv4)

  return !name.includes('.') || /\.(?:localhost|local|internal|lan|home\.arpa|ts\.net)$/.test(name)
}

/** Whether the inbox keeps `url` as a link: https, or http to this computer or a private network. */
export function isUsableLink(url: URL): boolean {
  const isLocal = isPrivateHost(url.hostname) || isLoopbackLink(url.href)

  return url.protocol === 'https:' || (url.protocol === 'http:' && isLocal)
}
