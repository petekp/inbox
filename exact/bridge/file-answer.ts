/** Every answer that shows a file or part of one. A policy starts from nothing allowed, and `policy` adds to it. */
export function answer(
  body: string | Blob,
  {
    type = 'text/html; charset=utf-8',
    policy = 'sandbox',
    status = 200,
    headers = {},
  }: {
    type?: string
    policy?: string
    status?: number
    headers?: Record<string, string>
  } = {},
): Response {
  return new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'connection-allowlist': '(response-origin)',
      'content-security-policy': `default-src 'none'; base-uri 'none'; form-action 'none'; ${policy}`,
      'content-type': type,
      'permissions-policy':
        'accelerometer=(), camera=(), clipboard-read=(), clipboard-write=(), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=(), web-share=()',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-dns-prefetch-control': 'off',
      ...headers,
    },
  })
}
