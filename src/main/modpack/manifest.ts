import { z } from 'zod'
import { instanceSchema, optionalIdSchema, versionSchema } from '../shared/validation'

// Only these directories belong to the pack. Never allow game/runtime or user data paths.
export const packPathSchema = z
  .string()
  .max(240)
  .refine((value) => {
    const parts = value.split('/')
    return (
      parts.length >= 2 &&
      ['mods', 'config', 'defaultconfigs', 'kubejs'].includes(parts[0]) &&
      parts.every(
        (part) =>
          /^[A-Za-z0-9_.+@() -]+$/.test(part) &&
          !/[. ]$/.test(part) &&
          !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)
      )
    )
  }, 'Nieprawidłowa ścieżka pliku paczki')

const lower = (value: string): string => value.toLowerCase()
export const sha256Schema = z
  .string()
  .regex(/^[a-f0-9]{64}$/i)
  .transform(lower)
export const sha512Schema = z
  .string()
  .regex(/^[a-f0-9]{128}$/i)
  .transform(lower)

/** A file the launcher installed. sha256 is always the digest of the bytes on disk. */
export const managedFileSchema = z
  .object({
    path: packPathSchema,
    sha256: sha256Schema,
    sha512: sha512Schema.optional()
  })
  .strict()

const manifestFileSchema = z
  .object({
    path: packPathSchema,
    // Either digest is enough; Modrinth publishes sha512, local tooling usually sha256.
    sha256: sha256Schema.optional(),
    sha512: sha512Schema.optional(),
    url: z.string().url().max(2048).optional(),
    curseforge: z
      .object({
        projectId: z.number().int().positive().max(2147483647),
        fileId: z.number().int().positive().max(2147483647)
      })
      .strict()
      .optional(),
    size: z
      .number()
      .int()
      .nonnegative()
      .max(2 * 1024 ** 3)
      .optional(),
    /** Id of the optional group this file belongs to; absent means always installed. */
    optional: optionalIdSchema.optional(),
    /**
     * Files outside mods/ normally keep local edits. true restores the pack version before every
     * launch, also over edits made by the player or rewritten by the mod itself.
     */
    overwrite: z.boolean().optional()
  })
  .strict()
  .refine(
    (file) => Boolean(file.url) !== Boolean(file.curseforge),
    'Podaj dokładnie jedno źródło: url albo curseforge'
  )
  .refine((file) => Boolean(file.sha256 || file.sha512), 'Podaj sumę sha256 lub sha512')

const optionalGroupSchema = z
  .object({
    id: optionalIdSchema,
    name: z.string().min(1).max(80),
    description: z.string().max(300).default(''),
    default: z.boolean().default(false)
  })
  .strict()

export const manifestSchema = z
  .object({
    version: versionSchema,
    name: z.string().min(1).max(80).optional(),
    minecraft: versionSchema,
    java: instanceSchema.shape.java.optional(),
    loader: instanceSchema.shape.loader,
    optional: z.array(optionalGroupSchema).max(50).optional(),
    files: z.array(manifestFileSchema).max(10000)
  })
  .strict()
  .superRefine((manifest, context) => {
    const paths = new Set<string>()
    for (const file of manifest.files) {
      const path = file.path.toLowerCase()
      if (paths.has(path)) context.addIssue({ code: 'custom', message: 'Powtórzona ścieżka pliku' })
      paths.add(path)
    }
    for (const path of paths) {
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) {
        if (paths.has(parts.slice(0, i).join('/')))
          context.addIssue({ code: 'custom', message: 'Konflikt pliku i katalogu' })
      }
    }
    const groups = new Set<string>()
    for (const group of manifest.optional ?? []) {
      if (groups.has(group.id))
        context.addIssue({ code: 'custom', message: 'Powtórzony identyfikator grupy opcjonalnej' })
      groups.add(group.id)
    }
    for (const file of manifest.files) {
      if (file.optional && !groups.has(file.optional))
        context.addIssue({ code: 'custom', message: `Nieznana grupa opcjonalna: ${file.optional}` })
    }
  })

export const packStateSchema = z
  .object({
    version: versionSchema.nullable(),
    files: z.array(managedFileSchema).max(20000),
    pending: z.array(managedFileSchema).max(20000).optional(),
    // What was installed, so the pack can start without reaching the pack source.
    name: z.string().min(1).max(80).optional(),
    minecraft: versionSchema.optional(),
    loader: instanceSchema.shape.loader.optional(),
    java: instanceSchema.shape.java.optional(),
    optional: z.array(optionalIdSchema).max(50).optional()
  })
  .strict()
export type PackManifest = z.infer<typeof manifestSchema>
export type ManifestFile = PackManifest['files'][number]
export type ManagedFile = z.infer<typeof managedFileSchema>
export type PackState = z.infer<typeof packStateSchema>
export interface Digests {
  sha256: string
  sha512: string
}

/** True when the bytes match every digest the manifest declares. */
export function matches(
  digests: Digests | null,
  file: { sha256?: string; sha512?: string }
): boolean {
  if (!digests) return false
  if (file.sha256 && digests.sha256 !== file.sha256) return false
  if (file.sha512 && digests.sha512 !== file.sha512) return false
  return Boolean(file.sha256 || file.sha512)
}

/** Ids of the optional groups that are switched on, given the user's choices. */
export function enabledGroups(
  manifest: Pick<PackManifest, 'optional'>,
  choices: Readonly<Record<string, boolean>>
): string[] {
  return (manifest.optional ?? [])
    .filter((group) => choices[group.id] ?? group.default)
    .map((group) => group.id)
}

/** Manifest files that should be on disk with the given optional groups switched on. */
export function selectedFiles(manifest: PackManifest, enabled: readonly string[]): ManifestFile[] {
  return manifest.files.filter((file) => !file.optional || enabled.includes(file.optional))
}
