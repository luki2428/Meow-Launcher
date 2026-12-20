import { z } from 'zod'
import type { PackIndexService } from '../modpack/PackIndexService'
import type { PackStudioService } from '../modpack/PackStudioService'
import type { PackWorkspace } from '../modpack/PackWorkspace'
import { encodePng, enlarge, pixels, TEXTURE_SIZES } from '../modpack/textures'
import type { DefineTool } from './tool'
import { withImage } from './tool'

const READ = { readOnly: true }
const id = z
  .string()
  .regex(/^#?[a-z0-9_.-]+:[a-z0-9_./-]+$/)
  .max(200)

export interface ContentToolDependencies {
  index: Pick<PackIndexService, 'items' | 'recipes' | 'tags'>
  studio: Pick<PackStudioService, 'exclusive'>
  workspace: Pick<PackWorkspace, 'writeTexture'>
}

/**
 * Tools for custom content with KubeJS: what items, recipes and tags the pack's mods already
 * have, and textures drawn as pixel art. Scripts themselves are written with write_pack_file.
 */
export function registerContentTools(tool: DefineTool, deps: ContentToolDependencies): void {
  tool(
    'find_items',
    'Szuka itemów i bloków w modach paczki (i w Minecrafcie) po id albo nazwie angielskiej lub polskiej (gdy mod ma polskie tłumaczenie; Minecraft ma tu tylko angielskie). Zwraca id do użycia w recepturach KubeJS. Pierwsze wywołanie po zmianie modów indeksuje JAR-y i trwa kilka sekund.',
    z
      .object({
        query: z
          .string()
          .min(2)
          .max(80)
          .describe('Fragment id albo nazwy, np. "brass" albo "mosiądz"'),
        limit: z.number().int().min(1).max(50).default(25)
      })
      .strict(),
    (args) => deps.index.items(args),
    READ
  )
  tool(
    'find_recipes',
    'Receptury z modów paczki: po id receptury, po wyniku (output) albo po składniku (uses: id itemu albo #tag). Zwraca JSON receptury, żeby ją usunąć lub zastąpić w KubeJS (ServerEvents.recipes).',
    z
      .object({
        id: id.optional().describe('Id receptury, np. minecraft:stick'),
        output: id.optional().describe('Id itemu, który receptura daje'),
        uses: id.optional().describe('Id itemu albo #tag, którego receptura używa'),
        limit: z.number().int().min(1).max(50).default(10)
      })
      .strict(),
    (args) => deps.index.recipes(args),
    READ
  )
  tool(
    'get_tags',
    'Tagi przedmiotów z modów paczki: zawartość tagu (tag, np. c:ingots/brass) albo tagi, do których należy item (item).',
    z
      .object({
        tag: id.optional().describe('Np. c:ingots/brass albo #c:ingots/brass'),
        item: id.optional().describe('Np. create:brass_ingot')
      })
      .strict(),
    (args) => deps.index.tags(args),
    READ
  )
  tool(
    'draw_texture',
    `Rysuje teksturę PNG jako pixel art i zapisuje ją w overrides/kubejs/assets/<namespace>/textures/. Każdy wiersz to ciąg znaków z palety (kropka = przezroczysty piksel); wierszy ${TEXTURE_SIZES.join(', ')} i tyle samo znaków w wierszu (itemy i bloki Minecrafta mają 16). Item zarejestrowany w KubeJS jako "ruby" bierze teksturę kubejs/assets/kubejs/textures/item/ruby.png. Zwraca powiększony podgląd.`,
    z
      .object({
        path: z
          .string()
          .min(10)
          .max(240)
          .describe('Np. kubejs/assets/kubejs/textures/item/ruby.png'),
        palette: z
          .record(z.string().min(1).max(2), z.string().max(9))
          .describe('Znak → kolor #RRGGBB albo #RRGGBBAA, np. {"r": "#9b111e", "h": "#e0115f"}'),
        rows: z
          .array(z.string().max(64))
          .min(16)
          .max(64)
          .describe('Wiersze od góry do dołu, np. 16 ciągów po 16 znaków')
      })
      .strict(),
    async (args) => {
      const image = pixels({ palette: args.palette, rows: args.rows })
      const saved = await deps.studio.exclusive(() =>
        deps.workspace.writeTexture(args.path, encodePng(image))
      )
      return withImage(
        {
          ...saved,
          size: image.width,
          hint: 'Podgląd jest powiększony. Tekstura trafi do gry testowej przy następnym uruchomieniu; KubeJS sam tworzy model itemu z tekstury o tej samej nazwie.'
        },
        encodePng(enlarge(image, Math.max(1, Math.floor(256 / image.width))))
      )
    }
  )
}
