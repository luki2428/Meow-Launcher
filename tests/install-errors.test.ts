import { test } from 'node:test'
import assert from 'node:assert/strict'
import log from 'electron-log/main'
import { describeError, failureKind } from '../src/main/shared/errorDetails'
import { LauncherError } from '../src/main/shared/LauncherError'
import { installFailure } from '../src/main/minecraft/MinecraftInstallerService'

log.transports.file.level = false
log.transports.console.level = false

const systemError = (code: string, syscall: string): Error =>
  Object.assign(new Error(`${code}: failed, ${syscall} 'C:\\Users\\gracz\\AppData\\file'`), {
    code,
    syscall
  })

// How @xmcl/file-transfer decorates a failed request before it rejects.
const xmclFailure = (error: Error, url: string): Error =>
  Object.assign(error, {
    phase: 'get',
    url,
    urls: [url],
    headers: { authorization: 'Bearer secret-token' },
    destination: 'C:\\Users\\gracz\\game\\file'
  })

const connectTimeout = (hash: string): Error =>
  xmclFailure(
    Object.assign(new Error('Connect Timeout Error'), {
      name: 'ConnectTimeoutError',
      code: 'UND_ERR_CONNECT_TIMEOUT'
    }),
    `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`
  )

test('the log summary groups the causes and leaves headers, paths and URL queries out', () => {
  const failure = new LauncherError(
    'MINECRAFT_INSTALL_FAILED',
    'x',
    new AggregateError([
      connectTimeout('aa11'),
      connectTimeout('bb22'),
      connectTimeout('cc33'),
      systemError('EPERM', 'rename')
    ])
  )
  const summary = describeError(failure)
  assert.equal(
    summary,
    '3x ConnectTimeoutError UND_ERR_CONNECT_TIMEOUT phase get resources.download.minecraft.net; Error EPERM rename'
  )
  assert.doesNotMatch(summary, /secret|Bearer|gracz|aa11/)

  // fetch() hides the real error in cause; the request phase and host of the wrapper stay.
  assert.equal(
    describeError(
      xmclFailure(
        new TypeError('fetch failed', { cause: systemError('ECONNRESET', 'read') }),
        'https://libraries.minecraft.net/lib.jar'
      )
    ),
    'Error ECONNRESET read phase get libraries.minecraft.net'
  )
  assert.equal(
    describeError(
      new Error(
        'Request https://release-assets.githubusercontent.com/a?sig=TOKEN&jwt=SECRET failed'
      )
    ),
    'Error "Request https://release-assets.githubusercontent.com/a failed"'
  )
  assert.equal(
    describeError(new LauncherError('DOWNLOAD_FAILED', 'Źródło pobierania zwróciło HTTP 404.')),
    'Error DOWNLOAD_FAILED "Źródło pobierania zwróciło HTTP 404."'
  )
  assert.equal(describeError(undefined), 'unknown')
})

test('the likely cause is told from the error codes', () => {
  assert.equal(
    failureKind(new AggregateError([connectTimeout('aa11'), systemError('EPERM', 'rename')])),
    'file-locked'
  )
  assert.equal(
    failureKind(
      new AggregateError([
        connectTimeout('aa11'),
        connectTimeout('bb22'),
        systemError('EPERM', 'rename')
      ])
    ),
    'network'
  )
  // A full disk is the cause whatever else failed along the way.
  assert.equal(
    failureKind(
      new AggregateError([
        connectTimeout('aa11'),
        connectTimeout('bb22'),
        systemError('ENOSPC', 'write')
      ])
    ),
    'disk-full'
  )
  assert.equal(
    failureKind(new LauncherError('X', 'y', systemError('EBUSY', 'rename'))),
    'file-locked'
  )
  // A firewall refuses the connection with EACCES.
  assert.equal(failureKind(systemError('EACCES', 'connect')), 'network')
  assert.equal(
    failureKind(new TypeError('fetch failed', { cause: systemError('ENOTFOUND', 'getaddrinfo') })),
    'network'
  )
  assert.equal(
    failureKind(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
    'network'
  )
  assert.equal(failureKind(new Error('Cannot find downloadable jar in client')), null)
  assert.equal(failureKind(new LauncherError('CHECKSUM_MISMATCH', 'x')), null)
  // An HTTP status is the server's answer (e.g. a loader version that does not exist), so it is
  // not blamed on the player's connection.
  const notFound = xmclFailure(
    Object.assign(new Error('Response status code 404'), {
      name: 'ResponseStatusCodeError',
      code: 'UND_ERR_RESPONSE_STATUS_CODE',
      statusCode: 404
    }),
    'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.999/installer.jar'
  )
  assert.equal(failureKind(notFound), null)
  assert.equal(failureKind(new LauncherError('DOWNLOAD_FAILED', 'HTTP 404')), null)
  assert.equal(
    describeError(notFound),
    'ResponseStatusCodeError UND_ERR_RESPONSE_STATUS_CODE HTTP 404 phase get maven.neoforged.net'
  )
})

test('a failed installation tells the player what to do when the cause is known', () => {
  const full = systemError('ENOSPC', 'write')
  const error = installFailure('MINECRAFT_INSTALL_FAILED', 'Fallback.', full)
  assert.equal(error.code, 'MINECRAFT_INSTALL_FAILED')
  assert.match(error.userMessage, /^Brakuje miejsca na dysku/)
  assert.equal(error.cause, full)
  assert.match(
    installFailure('MINECRAFT_INSTALL_FAILED', 'Fallback.', connectTimeout('aa11')).userMessage,
    /^Nie udało się pobrać plików gry/
  )
  assert.equal(
    installFailure('LOADER_INSTALL_FAILED', 'Fallback.', new Error('odd')).userMessage,
    'Fallback.'
  )
})
