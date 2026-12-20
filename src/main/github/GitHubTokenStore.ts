import { LauncherError } from '../shared/LauncherError'

interface Encryption {
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend?(): string
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

/** A fine-grained (github_pat_) or classic (ghp_ and similar) personal access token. */
const TOKEN = /^(?:github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{30,255})$/

/**
 * The developer's GitHub token for the pack repository, encrypted with the system keychain
 * (safeStorage). Without usable encryption it is kept only in memory until the launcher closes.
 * It never leaves the main process except in the Authorization header to api.github.com.
 */
export class GitHubTokenStore {
  private memory: string | null = null

  constructor(
    private readonly store: {
      get(key: 'githubToken'): string | null
      set(key: 'githubToken', value: string | null): void
    },
    private readonly encryption: Encryption
  ) {}

  get persistent(): boolean {
    return (
      this.encryption.isEncryptionAvailable() &&
      this.encryption.getSelectedStorageBackend?.() !== 'basic_text'
    )
  }

  get configured(): boolean {
    return this.get() !== null
  }

  get(): string | null {
    if (this.memory) return this.memory
    if (!this.persistent) return null
    const saved = this.store.get('githubToken')
    if (!saved) return null
    try {
      const token = this.encryption.decryptString(Buffer.from(saved, 'base64'))
      if (TOKEN.test(token)) {
        this.memory = token
        return token
      }
    } catch {
      // Unreadable (another user profile, reset keychain): the developer saves it again.
    }
    return null
  }

  set(token: string): void {
    const value = token.trim()
    if (!TOKEN.test(value))
      throw new LauncherError(
        'GITHUB_TOKEN_FORMAT',
        'To nie wygląda na token GitHub. Wklej token zaczynający się od github_pat_ albo ghp_.'
      )
    this.memory = value
    this.store.set(
      'githubToken',
      this.persistent ? this.encryption.encryptString(value).toString('base64') : null
    )
  }

  clear(): void {
    this.memory = null
    this.store.set('githubToken', null)
  }
}
