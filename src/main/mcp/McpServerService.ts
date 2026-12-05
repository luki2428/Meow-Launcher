import { createHash, timingSafeEqual } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createMcpHandler, McpServer, type McpHttpHandler } from '@modelcontextprotocol/server'
import log from 'electron-log/main'
import type { McpClient, McpStatus } from '../../shared/mcp'
import { LauncherError } from '../shared/LauncherError'

export const MCP_PORT = 23565
const HOST = '127.0.0.1'
const NAME = 'meow-launcher'
const MAX_BODY = 1024 * 1024
// Only what the MCP transport reads is forwarded from the HTTP request.
const FORWARDED = [
  'accept',
  'content-type',
  'mcp-protocol-version',
  'mcp-session-id',
  'last-event-id'
]

export interface McpServerOptions {
  version: string
  tokens: { token(): string; rotate(): string; readonly persistent: boolean }
  /** Gate checked on start and on every tool call: developer mode is on. */
  allowed(): boolean
  /** Adds the tools to a fresh server instance; `onCall` records activity. */
  register(server: McpServer, onCall: (tool: string) => void): void
  instructions: string
  /** 0 picks a free port (tests). */
  port?: number
}

/**
 * Local MCP server (Streamable HTTP) for AI clients such as Claude Code or Codex. Off by default,
 * reachable only from this computer and only with the bearer token. The SDK stays behind this
 * class; the rest of the launcher sees start/stop/status.
 */
export class McpServerService {
  /** 'change' whenever the status changes. */
  readonly events = new EventEmitter()
  private http?: Server
  private handler?: McpHttpHandler
  private port: number
  private error: string | null = null
  private lastCall: McpStatus['lastCall'] = null
  private calls = 0

  constructor(private readonly options: McpServerOptions) {
    this.port = options.port ?? MCP_PORT
  }

  get url(): string {
    return `http://${HOST}:${this.port}/mcp`
  }

  status(): McpStatus {
    return {
      running: this.http !== undefined,
      url: this.url,
      error: this.error,
      lastCall: this.lastCall ? { ...this.lastCall } : null,
      calls: this.calls,
      persistentToken: this.options.tokens.persistent
    }
  }

  private changed(): void {
    this.events.emit('change', this.status())
  }

  async start(): Promise<void> {
    if (!this.options.allowed())
      throw new LauncherError(
        'MCP_DEVELOPER_ONLY',
        'Serwer MCP działa tylko w trybie twórcy paczki. Najpierw go włącz.'
      )
    if (this.http) return
    this.options.tokens.token()
    const handler = createMcpHandler(
      () => {
        const server = new McpServer(
          { name: NAME, version: this.options.version },
          { instructions: this.options.instructions }
        )
        this.options.register(server, (tool) => this.record(tool))
        return server
      },
      { onerror: (error) => log.warn('MCP: request rejected', error.name) }
    )
    const http = createServer((request, response) => void this.serve(request, response))
    http.requestTimeout = 120_000
    try {
      await new Promise<void>((resolve, reject) => {
        http.once('error', reject)
        http.listen(this.options.port ?? MCP_PORT, HOST, () => {
          http.off('error', reject)
          resolve()
        })
      })
    } catch (error) {
      await handler.close().catch(() => {})
      const code = (error as NodeJS.ErrnoException).code
      this.error =
        code === 'EADDRINUSE' || code === 'EACCES'
          ? `Port ${this.port} jest zajęty przez inny program.`
          : 'Nie udało się uruchomić serwera MCP.'
      this.changed()
      throw new LauncherError('MCP_START_FAILED', this.error, error)
    }
    http.on('error', (error) => log.warn('MCP: server error', error.name))
    this.port = (http.address() as AddressInfo).port
    this.http = http
    this.handler = handler
    this.error = null
    log.info('MCP: listening', `${HOST}:${this.port}`)
    this.changed()
  }

  async stop(): Promise<void> {
    const http = this.http
    const handler = this.handler
    if (!http) return
    this.http = undefined
    this.handler = undefined
    http.closeAllConnections()
    await Promise.all([
      new Promise<void>((resolve) => http.close(() => resolve())),
      handler?.close().catch(() => {})
    ])
    log.info('MCP: stopped')
    this.changed()
  }

  rotateToken(): void {
    this.options.tokens.rotate()
    log.info('MCP: token replaced')
  }

  /** Ready-to-paste client configuration. Contains the token: send it only to the clipboard. */
  clientConfig(client: McpClient): string {
    const token = this.options.tokens.token()
    if (client === 'claude')
      return `claude mcp add --transport http --scope user ${NAME} ${this.url} --header "Authorization: Bearer ${token}"`
    return [
      `[mcp_servers.${NAME}]`,
      `url = "${this.url}"`,
      `http_headers = { "Authorization" = "Bearer ${token}" }`,
      ''
    ].join('\n')
  }

  private record(tool: string): void {
    this.calls++
    this.lastCall = { tool, at: Date.now() }
    log.info('MCP: tool', tool)
    this.changed()
  }

  private authorized(header: string | undefined): boolean {
    // Compare digests so the comparison takes the same time whatever the input length.
    const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
    return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${this.options.tokens.token()}`))
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const deny = (status: number, message: string, headers: Record<string, string> = {}): void => {
      response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers })
      response.end(message)
    }
    try {
      // DNS rebinding: a web page may reach 127.0.0.1, but not with our Host, and browsers
      // always send Origin on such requests. Command-line clients send neither problem.
      const host = request.headers.host
      if (host !== `${HOST}:${this.port}` && host !== `localhost:${this.port}`)
        return deny(403, 'Forbidden host')
      if (request.headers.origin !== undefined) return deny(403, 'Browser requests are not allowed')
      const url = new URL(request.url ?? '/', `http://${HOST}:${this.port}`)
      if (url.pathname !== '/mcp') return deny(404, 'Not found')
      if (!this.authorized(request.headers.authorization))
        return deny(401, 'Unauthorized', { 'www-authenticate': 'Bearer' })
      const method = request.method ?? 'GET'
      if (!['GET', 'POST', 'DELETE'].includes(method)) return deny(405, 'Method not allowed')
      const handler = this.handler
      if (!handler) return deny(503, 'Stopped')

      let body: Buffer | undefined
      if (method === 'POST') {
        const declared = Number(request.headers['content-length'] ?? 0)
        if (declared > MAX_BODY) return deny(413, 'Payload too large')
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of request as AsyncIterable<Buffer>) {
          size += chunk.length
          if (size > MAX_BODY) return deny(413, 'Payload too large')
          chunks.push(chunk)
        }
        body = Buffer.concat(chunks)
      }
      const headers = new Headers()
      for (const name of FORWARDED) {
        const value = request.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      const abort = new AbortController()
      response.once('close', () => abort.abort())
      const reply = await handler.fetch(
        new Request(url.href, {
          method,
          headers,
          body: body ? new Uint8Array(body) : undefined,
          signal: abort.signal
        })
      )
      response.writeHead(reply.status, Object.fromEntries(reply.headers))
      if (reply.body)
        for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
          if (!response.write(chunk))
            await Promise.race([once(response, 'drain'), once(response, 'close')])
          if (response.destroyed) return
        }
      response.end()
    } catch (error) {
      log.warn('MCP: request failed', error instanceof Error ? error.name : 'UnknownError')
      if (!response.headersSent) deny(500, 'Internal error')
      else response.destroy()
    }
  }
}
