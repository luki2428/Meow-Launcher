import { open, walkEntries, readEntry } from '@xmcl/unzip'
import { z } from 'zod'
import { LauncherError } from '../shared/LauncherError'

// Read metadata only; never extract or execute user JARs.
export async function modIds(path: string): Promise<string[]> {
  const zip = await open(path, { lazyEntries: true, autoClose: false })
  const ids = new Set<string>()
  try {
    await walkEntries(zip, async (entry) => {
      if (
        !['fabric.mod.json', 'META-INF/mods.toml', 'META-INF/neoforge.mods.toml'].includes(
          entry.fileName
        )
      )
        return false
      if (entry.uncompressedSize > 1024 * 1024)
        throw new LauncherError('USER_MOD_INVALID', 'Metadane moda są zbyt duże.')
      const text = (await readEntry(zip, entry)).toString('utf8')
      if (entry.fileName === 'fabric.mod.json') {
        const metadata = z
          .object({ id: z.string().regex(/^[a-z][a-z0-9_-]*$/) })
          .parse(JSON.parse(text))
        ids.add(metadata.id)
      } else {
        // Recognize ordinary literal modId assignments; complex TOML remains loader-validated.
        let modSection = false
        for (const line of text.split(/\r?\n/)) {
          if (/^\s*\[/.test(line)) modSection = /^\s*\[\[mods\]\]\s*(?:#.*)?$/.test(line)
          const match =
            modSection && line.match(/^\s*modId\s*=\s*["']([a-z][a-z0-9_-]*)["']\s*(?:#.*)?$/)
          if (match) ids.add(match[1])
        }
      }
      return false
    })
    return [...ids]
  } finally {
    zip.close()
  }
}
