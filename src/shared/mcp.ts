/** AI clients the MCP panel can produce a ready configuration for. */
export type McpClient = 'claude' | 'codex'

/** Local MCP server for pack authoring. Never carries the access token. */
export interface McpStatus {
  running: boolean
  /** Address clients connect to (also shown while stopped). */
  url: string
  error: string | null
  /** Most recent tool call, so the developer can see that a client is connected. */
  lastCall: { tool: string; at: number } | null
  calls: number
  /** False when the system cannot encrypt the token: it then changes on every start. */
  persistentToken: boolean
}
