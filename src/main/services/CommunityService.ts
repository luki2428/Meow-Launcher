import { z } from 'zod'
import { fetchJson, trustedUrl } from '../shared/network'
import { LauncherError } from '../shared/LauncherError'
import type { CommunityContent } from '../../shared/community'
import type { PackSource } from '../modpack/ModpackService'
import { serverAddressSchema } from './ServerStatusService'

const hosts = ['raw.githubusercontent.com']

/**
 * Where a remote pack manifest and its files may be downloaded from. Fixed at build time on
 * purpose: the remote config can point at a manifest, but it cannot widen this list.
 */
export const PACK_HOSTS: readonly string[] = [
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'raw.githubusercontent.com',
  'cdn.modrinth.com'
]

export const DEFAULT_EDITION_MESSAGE =
  'Kliknij GRAJ — launcher sam przygotuje Javę, Minecrafta i paczkę.'

const editionSchema = z.object({
  title: z.string().min(1).max(60).default('Meow Launcher'),
  name: z.string().min(1).max(80).default('Serwer modowany'),
  status: z.enum(['active', 'maintenance', 'coming-soon', 'ended']).default('active'),
  playEnabled: z.boolean().default(true),
  message: z.string().max(300).default(DEFAULT_EDITION_MESSAGE)
})

// Unknown keys are ignored so a newer config.json does not break older launchers.
export const communityConfigSchema = z.object({
  server: serverAddressSchema.nullable().default(null),
  edition: editionSchema.prefault({}),
  modpack: z
    .object({
      manifestUrl: z
        .string()
        .max(2048)
        .refine((value) => {
          try {
            trustedUrl(value, PACK_HOSTS)
            return true
          } catch {
            return false
          }
        }, 'Manifest paczki musi być na GitHubie lub Modrinth (https).')
    })
    .nullable()
    .default(null)
})
export type CommunityConfig = z.infer<typeof communityConfigSchema>

export const entriesSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(100),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      title: z.string().min(1).max(200),
      body: z.string().min(1).max(10000)
    })
  )
  .max(100)

export class CommunityService {
  private config: CommunityConfig = communityConfigSchema.parse({})
  private configLoaded = false
  private content: CommunityContent = { news: [], changelog: [], warning: null }
  private nextRefresh = 0
  private pending?: Promise<void>
  constructor(private readonly baseUrl: string) {}

  /** True once config.json was fetched and validated at least once in this session. */
  get loaded(): boolean {
    return this.configLoaded
  }

  /** Cached data; refreshed when stale, or now when `force` (user asked to retry). */
  async get(force = false): Promise<{ config: CommunityConfig; content: CommunityContent }> {
    if (!this.pending && (force || Date.now() >= this.nextRefresh)) {
      this.pending = this.refresh().finally(() => {
        this.pending = undefined
      })
    }
    await this.pending
    return structuredClone({ config: this.config, content: this.content })
  }

  /**
   * Pack source named by the remote config, or null when the config has no pack.
   * Throws when the config could not be loaded: launching vanilla by mistake is worse.
   */
  async packSource(): Promise<PackSource | null> {
    const { config } = await this.get(!this.configLoaded)
    if (!this.configLoaded)
      throw new LauncherError(
        'PACK_SOURCE_UNAVAILABLE',
        'Nie udało się pobrać konfiguracji launchera z GitHuba. Sprawdź połączenie i spróbuj ponownie.'
      )
    return config.modpack
      ? { manifestUrl: config.modpack.manifestUrl, allowedHosts: [...PACK_HOSTS] }
      : null
  }

  private async refresh(): Promise<void> {
    this.nextRefresh = Date.now() + 5 * 60_000
    const results = await Promise.allSettled(
      ['config', 'news', 'changelog'].map(async (name) => {
        const url = trustedUrl(`${this.baseUrl.replace(/\/$/, '')}/${name}.json`, hosts)
        const data = await fetchJson(url.href, hosts, AbortSignal.timeout(5000))
        if (name === 'config') {
          this.config = communityConfigSchema.parse(data)
          this.configLoaded = true
        } else
          this.content[name as 'news' | 'changelog'] = entriesSchema
            .parse(data)
            .sort((a, b) => b.date.localeCompare(a.date))
      })
    )
    // Until config.json has loaded once, try again soon instead of in five minutes.
    if (!this.configLoaded) this.nextRefresh = Date.now() + 15_000
    this.content.warning = results.some((r) => r.status === 'rejected')
      ? 'Nie udało się odświeżyć wszystkich informacji. Pokazujemy ostatnio pobrane treści, jeśli są dostępne.'
      : null
  }
}
