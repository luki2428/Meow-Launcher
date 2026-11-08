import { z } from 'zod'
import { LauncherError } from '../shared/LauncherError'
import { fetchJson, trustedUrl } from '../shared/network'

const apiHosts = ['api.curseforge.com'] as const
// Never combine this list with manifest-controlled hosts: requests carry our API key.
const downloadHosts = ['edge.forgecdn.net', 'mediafilez.forgecdn.net'] as const
const projectSchema = z.object({
  data: z.object({
    id: z.number().int(),
    gameId: z.number().int(),
    allowModDistribution: z.boolean().nullable()
  })
})
const fileSchema = z.object({
  data: z.object({
    id: z.number().int(),
    modId: z.number().int(),
    gameId: z.number().int(),
    isAvailable: z.boolean(),
    downloadUrl: z.string().url().max(2048).nullable()
  })
})

export class CurseForgeService {
  constructor(
    private readonly getApiKey: () => string | undefined = () => process.env.CURSEFORGE_API_KEY
  ) {}

  async resolve(
    reference: { projectId: number; fileId: number },
    signal?: AbortSignal
  ): Promise<{ url: string; hosts: readonly string[]; headers: Readonly<Record<string, string>> }> {
    signal?.throwIfAborted()
    const key = this.getApiKey()?.trim()
    if (!key)
      throw new LauncherError(
        'CURSEFORGE_KEY_MISSING',
        'Pobieranie z CurseForge wymaga konfiguracji CURSEFORGE_API_KEY w środowisku launchera.'
      )
    const headers = { 'x-api-key': key }
    const base = `https://api.curseforge.com/v1/mods/${reference.projectId}`
    try {
      const project = projectSchema.parse(await fetchJson(base, apiHosts, signal, headers)).data
      if (project.id !== reference.projectId || project.gameId !== 432)
        throw new Error('Invalid project')
      if (project.allowModDistribution === false) throw this.unavailable(reference)
      const file = fileSchema.parse(
        await fetchJson(`${base}/files/${reference.fileId}`, apiHosts, signal, headers)
      ).data
      if (file.id !== reference.fileId || file.modId !== reference.projectId || file.gameId !== 432)
        throw new Error('Invalid file')
      if (!file.isAvailable || !file.downloadUrl) throw this.unavailable(reference)
      const url = trustedUrl(file.downloadUrl, downloadHosts).href
      return { url, hosts: downloadHosts, headers }
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof LauncherError && error.code === 'CURSEFORGE_UNAVAILABLE') throw error
      // Do not attach network errors: they may contain authenticated request details.
      throw new LauncherError(
        'CURSEFORGE_REQUEST_FAILED',
        'Nie udało się pobrać informacji z CurseForge. Sprawdź klucz API, połączenie i dostępność pliku; spróbuj ponownie później.'
      )
    }
  }

  private unavailable(reference: { projectId: number; fileId: number }): LauncherError {
    return new LauncherError(
      'CURSEFORGE_UNAVAILABLE',
      `Plik CurseForge ${reference.projectId}/${reference.fileId} jest niedostępny lub autor nie zezwala na pobieranie przez zewnętrzne launchery. Skontaktuj się z administratorem paczki.`
    )
  }
}
