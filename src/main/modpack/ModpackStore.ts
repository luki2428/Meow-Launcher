import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { InstanceService } from '../minecraft/InstanceService'
import { inside } from '../shared/validation'
import { LauncherError } from '../shared/LauncherError'
import { packStateSchema, type Digests, type PackState } from './manifest'

export class ModpackStore {
  constructor(private readonly instances: InstanceService) {}

  async checked(path: string): Promise<string> {
    await this.instances.assertNoLinks(path)
    return path
  }

  async target(relative: string): Promise<string> {
    return this.checked(inside(this.instances.game('main'), relative))
  }

  async hash(path: string): Promise<string | null> {
    return (await this.hashes(path))?.sha256 ?? null
  }

  /** SHA-256 and SHA-512 from a single read; null when the file does not exist. */
  async hashes(path: string): Promise<Digests | null> {
    await this.checked(path)
    try {
      if (!(await lstat(path)).isFile())
        throw new LauncherError('MODPACK_PATH_CONFLICT', 'Plik paczki koliduje z katalogiem.')
      const sha256 = createHash('sha256')
      const sha512 = createHash('sha512')
      for await (const chunk of createReadStream(path)) {
        sha256.update(chunk)
        sha512.update(chunk)
      }
      return { sha256: sha256.digest('hex'), sha512: sha512.digest('hex') }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  /**
   * Copies a local file into staging and checks it like a download: the copy must have the
   * expected SHA-256 (and size), otherwise it is removed and the update stops.
   */
  async copyVerified(
    source: string,
    destination: string,
    sha256: string,
    size: number | undefined
  ): Promise<Digests> {
    await this.checked(source)
    await this.checked(destination)
    const temporary = await this.checked(destination + '.tmp')
    try {
      const digests = { sha256: createHash('sha256'), sha512: createHash('sha512') }
      let received = 0
      const file = await open(temporary, 'w')
      try {
        for await (const chunk of createReadStream(source) as AsyncIterable<Buffer>) {
          received += chunk.length
          digests.sha256.update(chunk)
          digests.sha512.update(chunk)
          await file.writeFile(chunk)
        }
      } finally {
        await file.close()
      }
      const result = { sha256: digests.sha256.digest('hex'), sha512: digests.sha512.digest('hex') }
      if (result.sha256 !== sha256 || (size !== undefined && received !== size))
        throw new LauncherError(
          'CHECKSUM_MISMATCH',
          'Plik z overrides/ zmienił się podczas przygotowania gry. Kliknij GRAJ ponownie.'
        )
      await rename(temporary, destination)
      return result
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }

  async read(): Promise<PackState> {
    const path = await this.checked(join(this.instances.root('main'), 'modpack-state.json'))
    try {
      if ((await lstat(path)).size > 8 * 1024 * 1024) throw new Error('State too large')
      return packStateSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: null, files: [] }
      throw new LauncherError(
        'MODPACK_STATE_INVALID',
        'Nie można odczytać stanu paczki. Przywróć plik modpack-state.json z kopii zapasowej.',
        error
      )
    }
  }

  async write(state: PackState): Promise<void> {
    const path = await this.checked(join(this.instances.root('main'), 'modpack-state.json'))
    const temporary = await this.checked(path + '.tmp')
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n')
    await rename(temporary, path)
  }
}
