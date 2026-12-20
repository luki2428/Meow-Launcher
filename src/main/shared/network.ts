import { createHash } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { LauncherError } from './LauncherError'

export function trustedUrl(value: string, hosts: readonly string[]): URL {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !hosts.includes(url.hostname)
  )
    throw new LauncherError('INVALID_URL', 'Źródło pobierania nie jest zaufane.')
  return url
}
export async function trustedFetch(
  value: string,
  hosts: readonly string[],
  signal: AbortSignal,
  headers?: Readonly<Record<string, string>>
): Promise<Response> {
  let url = trustedUrl(value, hosts)
  for (let redirects = 0; redirects < 6; redirects++) {
    const response = await fetch(url, { redirect: 'manual', signal, headers })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      url = trustedUrl(new URL(response.headers.get('location') ?? '', url).href, hosts)
      continue
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new LauncherError(
        'DOWNLOAD_FAILED',
        `Źródło pobierania zwróciło HTTP ${response.status}.`
      )
    }
    return response
  }
  throw new LauncherError('DOWNLOAD_FAILED', 'Zbyt wiele przekierowań pobierania.')
}
export async function fetchJson(
  url: string,
  hosts: readonly string[],
  signal?: AbortSignal,
  headers?: Readonly<Record<string, string>>
): Promise<unknown> {
  const response = await trustedFetch(
    url,
    hosts,
    AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]),
    headers
  )
  return JSON.parse((await readLimited(response, 8 * 1024 * 1024)).toString('utf8')) as unknown
}

/** The whole body, refused once it grows past max bytes. */
export async function readLimited(response: Response, max: number): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > max) throw new Error('Response too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/**
 * POSTs JSON to a trusted host and parses the JSON answer. Redirects are refused: a request body
 * is never replayed to another address.
 */
export async function postJson(
  url: string,
  hosts: readonly string[],
  body: unknown,
  signal?: AbortSignal,
  headers?: Readonly<Record<string, string>>
): Promise<unknown> {
  const response = await fetch(trustedUrl(url, hosts), {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]),
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new LauncherError('REQUEST_FAILED', `Serwer zwrócił HTTP ${response.status}.`)
  }
  return JSON.parse((await readLimited(response, 8 * 1024 * 1024)).toString('utf8')) as unknown
}
export async function downloadVerified(
  url: string,
  hosts: readonly string[],
  destination: string,
  checksum: string | { sha256?: string; sha512?: string },
  size: number | undefined,
  progress: (percent: number, bytesPerSecond: number, received: number) => void,
  signal?: AbortSignal,
  headers?: Readonly<Record<string, string>>
): Promise<{ sha256: string; sha512: string }> {
  const expected = typeof checksum === 'string' ? { sha256: checksum } : checksum
  if (!expected.sha256 && !expected.sha512) throw new Error('Missing checksum')
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      signal?.throwIfAborted()
      const response = await trustedFetch(
        url,
        hosts,
        AbortSignal.any([AbortSignal.timeout(600_000), ...(signal ? [signal] : [])]),
        headers
      )
      const file = await open(destination + '.tmp', 'w')
      let digests: { sha256: string; sha512: string }
      try {
        const sha256 = createHash('sha256')
        const sha512 = createHash('sha512')
        let received = 0
        const started = Date.now()
        for await (const chunk of response.body!) {
          received += chunk.length
          signal?.throwIfAborted()
          if (received > (size ?? 2 * 1024 ** 3)) throw new Error('Download exceeds expected size')
          sha256.update(chunk)
          sha512.update(chunk)
          await file.writeFile(chunk)
          progress(
            size ? Math.floor((received / size) * 100) : 0,
            Math.round(received / Math.max(0.001, (Date.now() - started) / 1000)),
            received
          )
        }
        digests = { sha256: sha256.digest('hex'), sha512: sha512.digest('hex') }
        if (
          (size !== undefined && received !== size) ||
          (expected.sha256 && digests.sha256 !== expected.sha256.toLowerCase()) ||
          (expected.sha512 && digests.sha512 !== expected.sha512.toLowerCase())
        )
          throw new LauncherError(
            'CHECKSUM_MISMATCH',
            'Pobrany plik ma niepoprawną sumę kontrolną lub rozmiar.'
          )
      } finally {
        await file.close()
      }
      await rename(destination + '.tmp', destination)
      return digests
    } catch (error) {
      await rm(destination + '.tmp', { force: true })
      signal?.throwIfAborted()
      if (attempt === 2) throw error
    }
  }
  throw new Error('Unreachable')
}
