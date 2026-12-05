import { z } from 'zod'
import type { PackStudioService } from '../modpack/PackStudioService'
import type { DefineTool } from './tool'

const READ = { readOnly: true, openWorld: true }
const MODRINTH = { openWorld: true }

const ref = z
  .string()
  .min(2)
  .max(240)
  .describe('Slug lub id projektu Modrinth albo ścieżka pliku w paczce, np. mods/jei.jar')
const project = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/)
  .describe('Slug lub id projektu Modrinth')
const groupId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
  .describe('Id grupy opcjonalnej: małe litery, cyfry, - i _')

/** Pack-editing tools. Every input is strict; nothing accepts URLs, paths to write or commands. */
export function registerPackTools(tool: DefineTool, studio: PackStudioService): void {
  tool(
    'get_pack',
    'Pokazuje lokalną paczkę: nazwę, wersję, loader, grupy opcjonalne i listę plików z projektami Modrinth.',
    z.object({}).strict(),
    () => studio.summary(),
    READ
  )
  tool(
    'search_mods',
    'Szuka modów na Modrinth zgodnych z Minecraftem i loaderem paczki. Pole inPack mówi, czy mod już jest w paczce.',
    z
      .object({
        query: z.string().max(200).describe('Szukana fraza, np. "minimap" albo "storage"'),
        limit: z.number().int().min(1).max(50).default(10),
        offset: z.number().int().min(0).max(10000).default(0)
      })
      .strict(),
    (args) => studio.search(args),
    READ
  )
  tool(
    'get_mod',
    'Szczegóły projektu Modrinth: strony (klient/serwer), licencja, zgodne wersje i ich zależności, wersja w paczce.',
    z.object({ project }).strict(),
    (args) => studio.mod(args),
    READ
  )
  tool(
    'add_mod',
    'Dodaje mod z Modrinth albo podmienia jego wersję, jeśli już jest w paczce. Bez version wybiera najnowsze wydanie zgodne z paczką. Domyślnie dodaje też wymagane zależności.',
    z
      .object({
        project,
        version: z
          .string()
          .regex(/^[A-Za-z0-9]{8}$/)
          .optional()
          .describe('Id konkretnej wersji z get_mod'),
        optional: groupId.optional().describe('Grupa opcjonalna, do której trafi mod'),
        dependencies: z.boolean().default(true).describe('Dodaj brakujące wymagane zależności')
      })
      .strict(),
    (args) => studio.addMod(args),
    MODRINTH
  )
  tool(
    'remove_mod',
    'Usuwa plik z paczki. Zależności nie są usuwane automatycznie.',
    z.object({ mod: ref }).strict(),
    (args) => studio.removeMod(args),
    MODRINTH
  )
  tool(
    'set_pack_info',
    'Zmienia nazwę paczki, jej wersję (np. 1.2.0 przed publikacją) albo wersję NeoForge 21.1.x.',
    z
      .object({
        name: z.string().min(1).max(80).optional(),
        version: z.string().min(1).max(100).optional(),
        neoforge: z.string().max(40).optional().describe('Np. 21.1.172')
      })
      .strict(),
    (args) => studio.setInfo(args)
  )
  tool(
    'set_optional_group',
    'Tworzy albo zmienia grupę modów opcjonalnych, które gracz włącza w zakładce Paczka.',
    z
      .object({
        id: groupId,
        name: z.string().min(1).max(80),
        description: z.string().max(300).default(''),
        default: z.boolean().default(false).describe('Czy grupa jest domyślnie włączona')
      })
      .strict(),
    (args) => studio.setOptionalGroup(args)
  )
  tool(
    'remove_optional_group',
    'Usuwa pustą grupę opcjonalną.',
    z.object({ id: groupId }).strict(),
    (args) => studio.removeOptionalGroup(args)
  )
  tool(
    'set_mod_group',
    'Przenosi mod do grupy opcjonalnej albo (group: null) do modów zawsze instalowanych.',
    z.object({ mod: ref, group: groupId.nullable() }).strict(),
    (args) => studio.setModGroup(args)
  )
  tool(
    'validate_pack',
    'Sprawdza paczkę z danymi Modrinth: brakujące wymagane zależności, niezgodne mody, złą wersję gry lub loadera, mody tylko serwerowe.',
    z.object({}).strict(),
    () => studio.validate(),
    READ
  )
}
