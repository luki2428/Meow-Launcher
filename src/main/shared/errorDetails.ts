import { ZodError } from 'zod'
import { LauncherError } from './LauncherError'

/** What most likely stopped a download or an installation, judged from the error codes. */
export type FailureKind = 'disk-full' | 'file-locked' | 'network'

const DISK_CODES = new Set(['ENOSPC', 'EDQUOT'])
// On files in the launcher's own folders these mostly mean an antivirus or another program
// holds the file. On a connect call EACCES/EPERM is a firewall instead.
const LOCK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENETDOWN',
  'ENETUNREACH',
  'EHOSTDOWN',
  'EHOSTUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
  // TLS refused, e.g. an antivirus scanning HTTPS or a wrong system clock.
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID'
  // Not HTTP status errors: a 404 means a wrong version or a removed file, not the player's
  // network, and the fallback message says more about that.
])
const NETWORK_NAMES = new Set(['TimeoutError'])
// Only these say nothing without their message; specific names are clear on their own.
const GENERIC_NAMES = new Set(['Error', 'TypeError', 'RangeError'])
const MAX_LEAVES = 20_000

interface Leaf {
  name: string
  code?: string
  syscall?: string
  status?: number
  phase?: string
  host?: string
  message?: string
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

function hostOf(value: unknown): string | undefined {
  try {
    return typeof value === 'string' ? new URL(value).hostname : undefined
  } catch {
    return undefined
  }
}

/** First line, without URL queries (signed GitHub links carry tokens there), at most 160 chars. */
function shortMessage(value: string): string {
  return value
    .split('\n')[0]
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1')
    .trim()
    .slice(0, 160)
}

function messageOf(error: object, name: string, code: string | undefined): string | undefined {
  if (error instanceof LauncherError) return shortMessage(error.userMessage)
  if (error instanceof ZodError)
    return error.issues
      .slice(0, 3)
      .map((issue) => issue.path.join('.') || 'root')
      .join(', ')
  if (code || !GENERIC_NAMES.has(name) || !(error instanceof Error)) return undefined
  return shortMessage(error.message) || undefined
}

/**
 * The errors at the bottom of the chain: causes and AggregateError members are followed, and the
 * XMCL request phase and host of a wrapper are passed down to what it wraps.
 */
function leaves(error: unknown): Leaf[] {
  const found: Leaf[] = []
  const seen = new Set<object>()
  const visit = (value: unknown, depth: number, phase?: string, host?: string): void => {
    if (!value || typeof value !== 'object' || seen.has(value) || depth > 8) return
    if (found.length >= MAX_LEAVES) return
    seen.add(value)
    const record = value as Record<string, unknown>
    phase = text(record.phase) ?? phase
    host = hostOf(record.url) ?? host
    const members = Array.isArray(record.errors) ? (record.errors as unknown[]) : []
    const cause = record.cause
    if (members.length > 0 || (cause && typeof cause === 'object')) {
      for (const member of members) visit(member, depth + 1, phase, host)
      visit(cause, depth + 1, phase, host)
      return
    }
    const name = value instanceof Error ? value.name : 'NonError'
    const code = text(record.code)
    const status =
      typeof record.statusCode === 'number'
        ? record.statusCode
        : typeof record.status === 'number'
          ? record.status
          : undefined
    found.push({
      name,
      code,
      syscall: text(record.syscall),
      status,
      phase,
      host,
      message: messageOf(value, name, code)
    })
  }
  visit(error, 0)
  return found
}

/**
 * A short summary of an error for the log: name, code, system call, HTTP status, XMCL phase and
 * host of every cause, grouped and counted. Never the error object itself, which XMCL decorates
 * with request headers and file paths.
 */
export function describeError(error: unknown): string {
  const groups = new Map<string, number>()
  for (const leaf of leaves(error)) {
    const key = [
      leaf.name,
      leaf.code,
      leaf.syscall,
      leaf.status !== undefined ? `HTTP ${leaf.status}` : undefined,
      leaf.phase ? `phase ${leaf.phase}` : undefined,
      leaf.host,
      leaf.message ? `"${leaf.message}"` : undefined
    ]
      .filter(Boolean)
      .join(' ')
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  if (groups.size === 0) return 'unknown'
  const sorted = [...groups].sort((a, b) => b[1] - a[1])
  const shown = sorted.slice(0, 5).map(([key, count]) => (count > 1 ? `${count}x ${key}` : key))
  const rest = sorted.slice(5).reduce((sum, [, count]) => sum + count, 0)
  return shown.join('; ') + (rest > 0 ? `; +${rest} more` : '')
}

/**
 * The likely cause of a failed download, or null when the codes do not tell. A full disk wins
 * over everything else; otherwise the more frequent of a locked file and a network error.
 */
export function failureKind(error: unknown): FailureKind | null {
  let locked = 0
  let network = 0
  for (const leaf of leaves(error)) {
    if (leaf.code && DISK_CODES.has(leaf.code)) return 'disk-full'
    if (leaf.code && LOCK_CODES.has(leaf.code)) {
      if (leaf.syscall === 'connect') network++
      else locked++
    } else if ((leaf.code && NETWORK_CODES.has(leaf.code)) || NETWORK_NAMES.has(leaf.name))
      network++
  }
  if (locked === 0 && network === 0) return null
  return locked >= network ? 'file-locked' : 'network'
}
