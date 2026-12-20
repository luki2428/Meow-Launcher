import { z } from 'zod'
import { LauncherError } from '../shared/LauncherError'
import type { GameFiles } from '../minecraft/GameLogService'
import type { PackStudioService } from '../modpack/PackStudioService'
import type { PackWorkspace } from '../modpack/PackWorkspace'
import type { DefineTool } from './tool'

const READ = { readOnly: true }

const path = z
  .string()
  .min(3)
  .max(240)
  .describe(
    'Ścieżka względem overrides/, np. config/jei/jei-client.ini albo kubejs/server_scripts/recipes.js'
  )
const offset = z
  .number()
  .int()
  .min(0)
  .max(10_000_000)
  .default(0)
  .describe('Od którego znaku czytać (nextOffset z poprzedniej odpowiedzi)')
const directory = z.string().min(1).max(240).optional()

export interface WorkspaceToolDependencies {
  /** Edits run in the studio's queue, so they never interleave with a pull or publish. */
  studio: Pick<PackStudioService, 'promoteOverrideMods' | 'exclusive'>
  workspace: Pick<PackWorkspace, 'list' | 'read' | 'write' | 'remove'>
  game: GameFiles
  /** Local changes since the last pull or publish; no network. */
  changes(): Promise<object>
  /** The test game is being prepared and reads overrides/ right now. */
  preparing(): boolean
  /** What a server pack would contain; the build itself is a button in the launcher. */
  serverPack(): Promise<object>
}

/**
 * Tools for the pack's own files: overrides/ (configs, KubeJS scripts, mods that are not on
 * Modrinth) and the configuration the test game generated. Writes go only to config/,
 * defaultconfigs/ and kubejs/ of overrides/, as text; mod JARs are never written by the assistant.
 */
export function registerWorkspaceTools(tool: DefineTool, deps: WorkspaceToolDependencies): void {
  tool(
    'match_override_mods',
    'Zamienia pliki .jar z overrides/mods (np. mody skopiowane z paczki CurseForge) na wpisy z Modrinth, gdy Modrinth ma identyczny plik (ta sama suma SHA-512). Pozostałe zostają w overrides/ z informacją o licencji.',
    z.object({}).strict(),
    async () => {
      if (deps.preparing())
        throw new LauncherError('GAME_BUSY', 'Poczekaj, aż gra testowa skończy się przygotowywać.')
      return deps.studio.promoteOverrideMods()
    },
    { openWorld: true }
  )
  tool(
    'list_pack_files',
    'Lista plików w overrides/ paczki (config, defaultconfigs, kubejs, mods spoza Modrinth). overwrite: true oznacza plik przywracany u graczy przed każdą grą (overwrite.txt).',
    z.object({ directory: directory.describe('Np. config albo kubejs/server_scripts') }).strict(),
    (args) => deps.workspace.list(args.directory),
    READ
  )
  tool(
    'read_pack_file',
    'Czyta plik tekstowy z overrides/ paczki. Dla pliku .jar zwraca id, nazwę, wersję i licencję moda.',
    z.object({ path, offset }).strict(),
    (args) => deps.workspace.read(args.path, args.offset),
    READ
  )
  tool(
    'write_pack_file',
    'Zapisuje plik tekstowy w overrides/config, overrides/defaultconfigs albo overrides/kubejs (konfiguracje modów, skrypty KubeJS). Zastępuje cały plik. Trafi do paczki przy publikacji i do gry testowej przy następnym GRAJ.',
    z
      .object({
        path,
        content: z
          .string()
          .max(512 * 1024)
          .describe('Cała nowa treść pliku (UTF-8)')
      })
      .strict(),
    (args) => deps.studio.exclusive(() => deps.workspace.write(args.path, args.content))
  )
  tool(
    'delete_pack_file',
    'Usuwa plik z overrides/ (do kosza systemu). Mod z overrides/mods usuń, gdy dodajesz jego wersję z Modrinth przez add_mod.',
    z.object({ path }).strict(),
    (args) => deps.studio.exclusive(() => deps.workspace.remove(args.path)),
    { destructive: true }
  )
  tool(
    'list_game_files',
    'Lista plików config, defaultconfigs i kubejs wygenerowanych przez grę testową. Przydaje się, żeby znaleźć domyślną konfigurację moda.',
    z.object({ directory: directory.describe('Np. config albo config/jei') }).strict(),
    (args) => deps.game.list(args.directory),
    READ
  )
  tool(
    'read_game_file',
    'Czyta plik config, defaultconfigs albo kubejs z gry testowej (tylko odczyt). Zmienioną wersję zapisz przez write_pack_file, żeby trafiła do paczki.',
    z
      .object({
        path: z.string().min(3).max(240).describe('Np. config/jei/jei-client.ini'),
        offset
      })
      .strict(),
    (args) => deps.game.read(args.path, args.offset),
    READ
  )
  tool(
    'get_server_pack_plan',
    'Plan paczki dla serwera multiplayer: które mody trafią na serwer, które zostaną pominięte (tylko u gracza według Modrinth) i dlaczego, mody do sprawdzenia i problemy (np. mod serwera wymaga pominiętego). Samą paczkę .zip twórca tworzy przyciskiem w launcherze.',
    z.object({}).strict(),
    () => deps.serverPack(),
    { readOnly: true, openWorld: true }
  )
  tool(
    'get_pack_changes',
    'Co zmieniło się w paczce od ostatniego pobrania z GitHuba albo publikacji: dodane, zmienione i usunięte mody oraz pliki overrides/. Nie łączy się z internetem.',
    z.object({}).strict(),
    () => deps.changes(),
    READ
  )
}
