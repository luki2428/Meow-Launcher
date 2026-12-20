import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import log from 'electron-log/main'
import { z, ZodError } from 'zod'
import { LauncherError } from '../shared/LauncherError'

export interface ToolOptions {
  /** Only reads; changes nothing in the pack or the game. */
  readOnly?: boolean
  /** Reaches outside the launcher (Modrinth). */
  openWorld?: boolean
  /** Ends something the user may be in the middle of (the running game). */
  destructive?: boolean
}

export type DefineTool = <S extends z.ZodObject>(
  name: string,
  description: string,
  input: S,
  action: (args: z.infer<S>) => Promise<object | string>,
  options?: ToolOptions
) => void

/**
 * Returns a helper that registers tools with one shared gate (developer mode), activity record
 * and error handling. Inputs are validated by the SDK against the strict zod schema; results are
 * text (JSON for data), errors become user-facing messages without internals.
 */
export function toolRegistrar(
  server: McpServer,
  allowed: () => boolean,
  onCall: (tool: string) => void
): DefineTool {
  return (name, description, input, action, options = {}) => {
    // A concrete schema type keeps the SDK's callback type resolvable.
    const inputSchema: z.ZodObject = input
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        annotations: {
          readOnlyHint: options.readOnly ?? false,
          destructiveHint: options.destructive ?? false,
          openWorldHint: options.openWorld ?? false
        }
      },
      async (args) => {
        onCall(name)
        try {
          if (!allowed())
            throw new LauncherError(
              'MCP_DEVELOPER_ONLY',
              'Tryb twórcy paczki jest wyłączony. Włącz go w launcherze.'
            )
          const data = await action(args as z.infer<typeof input>)
          if (isImage(data))
            return {
              content: [
                { type: 'text', text: JSON.stringify(data.data) },
                { type: 'image', data: data.png.toString('base64'), mimeType: 'image/png' }
              ]
            }
          return text(typeof data === 'string' ? data : JSON.stringify(data))
        } catch (error) {
          return text(describe(name, error), true)
        }
      }
    )
  }
}

const IMAGE = Symbol('image')

/** A tool result with a PNG for the model to look at, e.g. a drawn texture. */
export interface ImageReply {
  readonly [IMAGE]: true
  readonly data: object
  readonly png: Buffer
}

export function withImage(data: object, png: Buffer): ImageReply {
  return { [IMAGE]: true, data, png }
}

const isImage = (value: unknown): value is ImageReply =>
  typeof value === 'object' && value !== null && IMAGE in value

function text(value: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) }
}

function describe(tool: string, error: unknown): string {
  if (error instanceof LauncherError) return error.userMessage
  if (error instanceof ZodError)
    return `Nieprawidłowe dane: ${error.issues[0]?.message ?? 'sprawdź argumenty'}`
  log.warn('MCP: tool failed', tool, error instanceof Error ? error.name : 'UnknownError')
  return 'Operacja nie powiodła się. Szczegóły są w logach launchera.'
}
