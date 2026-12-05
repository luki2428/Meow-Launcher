import { randomBytes } from 'node:crypto'

interface Encryption {
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend?(): string
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

/**
 * The MCP access token, encrypted with the system keychain (safeStorage). Without usable
 * encryption the token lives only in memory and changes with every launcher start.
 */
export class McpTokenStore {
  private memory: string | null = null

  constructor(
    private readonly store: {
      get(key: 'mcpToken'): string | null
      set(key: 'mcpToken', value: string | null): void
    },
    private readonly encryption: Encryption
  ) {}

  get persistent(): boolean {
    return (
      this.encryption.isEncryptionAvailable() &&
      this.encryption.getSelectedStorageBackend?.() !== 'basic_text'
    )
  }

  /** The current token, created on first use. */
  token(): string {
    if (this.memory) return this.memory
    if (this.persistent) {
      const saved = this.store.get('mcpToken')
      if (saved) {
        try {
          this.memory = this.encryption.decryptString(Buffer.from(saved, 'base64'))
          if (/^[A-Za-z0-9_-]{43}$/.test(this.memory)) return this.memory
        } catch {
          // Unreadable (e.g. another user profile): replace it below.
        }
      }
    }
    return this.rotate()
  }

  /** Replaces the token; clients configured with the old one stop working. */
  rotate(): string {
    this.memory = randomBytes(32).toString('base64url')
    this.store.set(
      'mcpToken',
      this.persistent ? this.encryption.encryptString(this.memory).toString('base64') : null
    )
    return this.memory
  }
}
