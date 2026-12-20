import { createHash } from 'node:crypto'
import { open, readFile, rename, rm } from 'node:fs/promises'
import { z } from 'zod'
import { LauncherError } from '../shared/LauncherError'
import { readLimited, trustedUrl } from '../shared/network'

const API = 'https://api.github.com'
// The token goes only here. Never merge this list with the pack hosts or any configurable list.
const HOSTS = ['api.github.com'] as const
const API_VERSION = '2022-11-28'
const MAX_JSON = 16 * 1024 * 1024
/** GitHub serves blobs up to 100 MB through the API. */
export const MAX_BLOB = 100 * 1024 * 1024

/** owner/name of a GitHub repository. */
export const repoSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/,
    'Podaj repozytorium jako właściciel/nazwa'
  )
  .refine((value) => !value.endsWith('.git') && !value.split('/')[1].startsWith('.'))
/** A branch name: no "..", no leading or trailing slash, safe characters only. */
export const branchSchema = z
  .string()
  .regex(/^[A-Za-z0-9._/-]{1,100}$/, 'Nieprawidłowa nazwa gałęzi')
  .refine(
    (value) =>
      !value.includes('..') &&
      !value.startsWith('/') &&
      !value.endsWith('/') &&
      !value.includes('//') &&
      !value.endsWith('.lock')
  )
export const gitShaSchema = z.string().regex(/^[a-f0-9]{40}$/)

const treeEntrySchema = z.object({
  path: z.string().min(1).max(4096),
  mode: z.string().max(10),
  type: z.string().max(10),
  sha: gitShaSchema,
  size: z.number().int().nonnegative().optional()
})
export type TreeEntry = z.infer<typeof treeEntrySchema>

/** Git's object id of the bytes: SHA-1 of "blob <size>\0" followed by the content. */
export function gitBlobId(content: Buffer): string {
  return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')
}

/**
 * A new tree entry: a file already uploaded as a blob (sha), a UTF-8 text file GitHub stores
 * from the request itself (content), or a deletion (sha null).
 */
export type TreeChange = { path: string; sha: string | null } | { path: string; content: string }

/**
 * Thin client for the GitHub REST API (Git database endpoints) used to pull and publish the pack
 * repository. Every request goes to api.github.com only, with the token in the Authorization
 * header; redirects are refused so the token is never replayed elsewhere. Errors carry no
 * request details.
 */
export class GitHubClient {
  constructor(
    private readonly token: () => string | null,
    private readonly userAgent: string,
    private readonly fetcher: (url: URL, init: RequestInit) => Promise<Response> = (url, init) =>
      fetch(url, init)
  ) {}

  private async send(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    options: { body?: unknown; raw?: boolean; timeout?: number } = {}
  ): Promise<Response> {
    const token = this.token()
    if (!token)
      throw new LauncherError(
        'GITHUB_TOKEN_MISSING',
        'Najpierw zapisz token GitHub w Ustawienia → Dla twórcy paczki.'
      )
    const url = trustedUrl(API + path, HOSTS)
    let response: Response
    try {
      response = await this.fetcher(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(options.timeout ?? 60_000),
        headers: {
          Accept: options.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': API_VERSION,
          'User-Agent': this.userAgent,
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
      })
    } catch {
      // Do not attach the error: it may describe the authenticated request.
      throw new LauncherError(
        'GITHUB_UNREACHABLE',
        'Nie udało się połączyć z GitHubem. Sprawdź internet i spróbuj ponownie.'
      )
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw failure(response.status)
    }
    return response
  }

  private async json<T>(
    schema: z.ZodType<T>,
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
    timeout?: number
  ): Promise<T> {
    const response = await this.send(method, path, { body, timeout })
    let data: unknown
    try {
      data = JSON.parse((await readLimited(response, MAX_JSON)).toString('utf8'))
    } catch {
      throw new LauncherError('GITHUB_FAILED', 'GitHub zwrócił nieoczekiwaną odpowiedź.')
    }
    const parsed = schema.safeParse(data)
    if (!parsed.success)
      throw new LauncherError('GITHUB_FAILED', 'GitHub zwrócił nieoczekiwaną odpowiedź.')
    return parsed.data
  }

  /** Checks that the repository exists and the token can see it. */
  async repository(
    repo: string
  ): Promise<{ name: string; private: boolean; push: boolean | null }> {
    const data = await this.json(
      z.object({
        full_name: z.string().max(200),
        private: z.boolean(),
        permissions: z.object({ push: z.boolean() }).partial().optional()
      }),
      'GET',
      `/repos/${repoSchema.parse(repo)}`
    )
    return { name: data.full_name, private: data.private, push: data.permissions?.push ?? null }
  }

  /** Commit the branch points at. */
  async head(repo: string, branch: string): Promise<string> {
    const data = await this.json(
      z.object({ object: z.object({ sha: gitShaSchema, type: z.literal('commit') }) }),
      'GET',
      `/repos/${repoSchema.parse(repo)}/git/ref/heads/${branchSchema.parse(branch)}`
    )
    return data.object.sha
  }

  /** Root tree of a commit. */
  async commitTree(repo: string, commit: string): Promise<string> {
    const data = await this.json(
      z.object({ tree: z.object({ sha: gitShaSchema }) }),
      'GET',
      `/repos/${repoSchema.parse(repo)}/git/commits/${gitShaSchema.parse(commit)}`
    )
    return data.tree.sha
  }

  /** Every entry of a tree, recursively. Refuses a listing GitHub had to cut short. */
  async tree(repo: string, tree: string): Promise<TreeEntry[]> {
    const data = await this.json(
      z.object({ truncated: z.boolean(), tree: z.array(treeEntrySchema).max(100_000) }),
      'GET',
      `/repos/${repoSchema.parse(repo)}/git/trees/${gitShaSchema.parse(tree)}?recursive=1`
    )
    if (data.truncated)
      throw new LauncherError(
        'GITHUB_TREE_TOO_LARGE',
        'Repozytorium ma zbyt wiele plików, żeby pobrać je naraz.'
      )
    return data.tree
  }

  /** Content of a small blob, checked against its id. */
  async blob(repo: string, sha: string, max: number): Promise<Buffer> {
    const response = await this.send(
      'GET',
      `/repos/${repoSchema.parse(repo)}/git/blobs/${gitShaSchema.parse(sha)}`,
      { raw: true }
    )
    let content: Buffer
    try {
      content = await readLimited(response, max)
    } catch {
      throw new LauncherError('GITHUB_FILE_TOO_LARGE', 'Plik w repozytorium jest zbyt duży.')
    }
    if (gitBlobId(content) !== sha)
      throw new LauncherError('GITHUB_CHECKSUM', 'Pobrany plik nie zgadza się z repozytorium.')
    return content
  }

  /**
   * Streams a blob of the known size into a file (via .tmp), checked against its id before it is
   * renamed into place.
   */
  async downloadBlob(repo: string, sha: string, destination: string, size: number): Promise<void> {
    if (size > MAX_BLOB)
      throw new LauncherError('GITHUB_FILE_TOO_LARGE', 'Plik w repozytorium jest zbyt duży.')
    const response = await this.send(
      'GET',
      `/repos/${repoSchema.parse(repo)}/git/blobs/${gitShaSchema.parse(sha)}`,
      { raw: true, timeout: 600_000 }
    )
    const temporary = destination + '.tmp'
    const file = await open(temporary, 'w')
    try {
      const hash = createHash('sha1').update(`blob ${size}\0`)
      let received = 0
      for await (const chunk of response.body ?? []) {
        received += chunk.length
        if (received > size)
          throw new LauncherError('GITHUB_CHECKSUM', 'Pobrany plik nie zgadza się z repozytorium.')
        hash.update(chunk)
        await file.writeFile(chunk)
      }
      await file.close()
      if (received !== size || hash.digest('hex') !== sha)
        throw new LauncherError('GITHUB_CHECKSUM', 'Pobrany plik nie zgadza się z repozytorium.')
      await rename(temporary, destination)
    } catch (error) {
      await file.close().catch(() => {})
      await rm(temporary, { force: true })
      if (error instanceof LauncherError) throw error
      throw new LauncherError('GITHUB_UNREACHABLE', 'Pobieranie pliku z GitHuba przerwane.')
    }
  }

  /** Uploads a file as a blob; GitHub must answer with the id computed locally. */
  async createBlob(repo: string, path: string): Promise<string> {
    const content = await readFile(path)
    const data = await this.json(
      z.object({ sha: gitShaSchema }),
      'POST',
      `/repos/${repoSchema.parse(repo)}/git/blobs`,
      { content: content.toString('base64'), encoding: 'base64' },
      600_000
    )
    if (data.sha !== gitBlobId(content))
      throw new LauncherError('GITHUB_CHECKSUM', 'GitHub zapisał inny plik niż wysłany.')
    return data.sha
  }

  /** A tree made of the base tree with the given files replaced, added or (sha null) deleted. */
  async createTree(repo: string, base: string, changes: TreeChange[]): Promise<string> {
    const data = await this.json(
      z.object({ sha: gitShaSchema }),
      'POST',
      `/repos/${repoSchema.parse(repo)}/git/trees`,
      {
        base_tree: gitShaSchema.parse(base),
        tree: changes.map((change) => ({
          path: change.path,
          mode: '100644',
          type: 'blob',
          ...('content' in change ? { content: change.content } : { sha: change.sha })
        }))
      }
    )
    return data.sha
  }

  async createCommit(repo: string, message: string, tree: string, parent: string): Promise<string> {
    const data = await this.json(
      z.object({ sha: gitShaSchema }),
      'POST',
      `/repos/${repoSchema.parse(repo)}/git/commits`,
      { message, tree: gitShaSchema.parse(tree), parents: [gitShaSchema.parse(parent)] }
    )
    return data.sha
  }

  /** Moves the branch to the commit, only as a fast-forward (never forced). */
  async updateBranch(repo: string, branch: string, commit: string): Promise<void> {
    await this.json(
      z.object({ object: z.object({ sha: gitShaSchema }) }),
      'PATCH',
      `/repos/${repoSchema.parse(repo)}/git/refs/heads/${branchSchema.parse(branch)}`,
      { sha: gitShaSchema.parse(commit), force: false }
    )
  }

  /** Tag of the newest full release, or null when there is none. */
  async latestRelease(repo: string): Promise<string | null> {
    try {
      const data = await this.json(
        z.object({ tag_name: z.string().max(200) }),
        'GET',
        `/repos/${repoSchema.parse(repo)}/releases/latest`
      )
      return data.tag_name
    } catch (error) {
      if (error instanceof LauncherError && error.code === 'GITHUB_NOT_FOUND') return null
      throw error
    }
  }
}

function failure(status: number): LauncherError {
  switch (status) {
    case 401:
      return new LauncherError(
        'GITHUB_TOKEN_INVALID',
        'Token GitHub jest nieprawidłowy albo wygasł. Wygeneruj nowy i zapisz go ponownie.'
      )
    case 403:
      return new LauncherError(
        'GITHUB_FORBIDDEN',
        'Token nie ma dostępu do tego repozytorium (potrzebne uprawnienie Contents: Read and write) albo GitHub chwilowo ogranicza zapytania.'
      )
    case 404:
      return new LauncherError(
        'GITHUB_NOT_FOUND',
        'Nie znaleziono repozytorium albo gałęzi. Sprawdź nazwę i to, czy token ma dostęp do tego repozytorium.'
      )
    case 409:
      return new LauncherError(
        'GITHUB_CONFLICT',
        'Repozytorium jest puste albo właśnie się zmienia. Upewnij się, że ma co najmniej jeden commit, i spróbuj ponownie.'
      )
    case 429:
      return new LauncherError(
        'GITHUB_RATE_LIMITED',
        'GitHub chwilowo ogranicza zapytania. Spróbuj ponownie za kilka minut.'
      )
    case 422:
      return new LauncherError(
        'GITHUB_REJECTED',
        'GitHub odrzucił zmianę, zwykle dlatego, że w repozytorium pojawiły się nowe commity. Przygotuj publikację ponownie.'
      )
    default:
      return new LauncherError(
        'GITHUB_FAILED',
        `GitHub odpowiedział błędem ${status}. Spróbuj ponownie później.`
      )
  }
}
