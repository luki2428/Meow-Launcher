import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { crc32 } from 'node:zlib'
import { LauncherError } from './LauncherError'

// Classic ZIP limits; past them ZIP64 would be needed, which this writer does not do.
const MAX_ENTRIES = 65_534
const MAX_SIZE = 0xfffffffe

interface Written {
  name: Buffer
  crc: number
  size: number
  offset: number
}

function dosTime(date: Date): { time: number; day: number } {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  }
}

function tooLarge(): LauncherError {
  return new LauncherError(
    'ARCHIVE_TOO_LARGE',
    'Archiwum przekroczyłoby 4 GB albo 65 534 pliki, czego zwykły ZIP nie obsługuje.'
  )
}

/**
 * Writes a ZIP with stored (uncompressed) entries, which every unzip tool and server panel
 * reads. Each file is read twice: once for its CRC (and the digests the caller expects), then
 * copied; a file that changes in between stops the archive instead of corrupting it.
 */
export class ZipWriter {
  private readonly written: Written[] = []
  private offset = 0
  private readonly stamp = dosTime(new Date())

  private constructor(private readonly handle: FileHandle) {}

  static async create(path: string): Promise<ZipWriter> {
    return new ZipWriter(await open(path, 'w'))
  }

  private async write(buffer: Buffer): Promise<void> {
    await this.handle.write(buffer)
    this.offset += buffer.length
    if (this.offset > MAX_SIZE) throw tooLarge()
  }

  private header(name: Buffer, crc: number, size: number): Buffer {
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8) // stored
    local.writeUInt16LE(this.stamp.time, 10)
    local.writeUInt16LE(this.stamp.day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    return Buffer.concat([local, name])
  }

  private entryName(name: string): Buffer {
    if (
      !/^[\x21-\x7e][\x20-\x7e]*$/.test(name) ||
      name.startsWith('/') ||
      name.includes('\\') ||
      name.split('/').some((part) => part === '..' || part === '.' || part === '')
    )
      throw new LauncherError('ARCHIVE_INVALID', `Nieprawidłowa nazwa w archiwum: ${name}`)
    if (this.written.length >= MAX_ENTRIES) throw tooLarge()
    return Buffer.from(name, 'ascii')
  }

  /** Adds bytes held in memory, e.g. a generated text file. */
  async addBuffer(name: string, data: Buffer): Promise<void> {
    const encoded = this.entryName(name)
    if (data.length > MAX_SIZE) throw tooLarge()
    const crc = crc32(data) >>> 0
    const offset = this.offset
    await this.write(this.header(encoded, crc, data.length))
    await this.write(data)
    this.written.push({ name: encoded, crc, size: data.length, offset })
  }

  /**
   * Adds a file from disk. With `expect`, the file must have those digests, checked before
   * anything of it is written.
   */
  async addFile(
    name: string,
    source: string,
    expect: { sha256?: string; sha512?: string } = {}
  ): Promise<void> {
    const encoded = this.entryName(name)
    const sha256 = expect.sha256 ? createHash('sha256') : null
    const sha512 = expect.sha512 ? createHash('sha512') : null
    let crc = 0
    let size = 0
    for await (const chunk of createReadStream(source) as AsyncIterable<Buffer>) {
      crc = crc32(chunk, crc)
      size += chunk.length
      sha256?.update(chunk)
      sha512?.update(chunk)
    }
    if (size > MAX_SIZE) throw tooLarge()
    if (
      (sha256 && sha256.digest('hex') !== expect.sha256) ||
      (sha512 && sha512.digest('hex') !== expect.sha512)
    )
      throw new LauncherError('CHECKSUM_MISMATCH', `Plik ${name} ma inną sumę niż w paczce.`)
    const offset = this.offset
    await this.write(this.header(encoded, crc >>> 0, size))
    let copied = 0
    let check = 0
    for await (const chunk of createReadStream(source) as AsyncIterable<Buffer>) {
      check = crc32(chunk, check)
      copied += chunk.length
      await this.write(chunk)
    }
    if (copied !== size || check >>> 0 !== crc >>> 0)
      throw new LauncherError(
        'ARCHIVE_SOURCE_CHANGED',
        `Plik ${name} zmienił się podczas tworzenia archiwum. Spróbuj ponownie.`
      )
    this.written.push({ name: encoded, crc: crc >>> 0, size, offset })
  }

  /** Writes the central directory and closes the file. Returns the archive size in bytes. */
  async close(): Promise<number> {
    try {
      const start = this.offset
      for (const entry of this.written) {
        const central = Buffer.alloc(46)
        central.writeUInt32LE(0x02014b50, 0)
        central.writeUInt16LE(20, 4)
        central.writeUInt16LE(20, 6)
        central.writeUInt16LE(0, 8)
        central.writeUInt16LE(0, 10)
        central.writeUInt16LE(this.stamp.time, 12)
        central.writeUInt16LE(this.stamp.day, 14)
        central.writeUInt32LE(entry.crc, 16)
        central.writeUInt32LE(entry.size, 20)
        central.writeUInt32LE(entry.size, 24)
        central.writeUInt16LE(entry.name.length, 28)
        central.writeUInt32LE(entry.offset, 42)
        await this.write(Buffer.concat([central, entry.name]))
      }
      const end = Buffer.alloc(22)
      end.writeUInt32LE(0x06054b50, 0)
      end.writeUInt16LE(this.written.length, 8)
      end.writeUInt16LE(this.written.length, 10)
      end.writeUInt32LE(this.offset - start, 12)
      end.writeUInt32LE(start, 16)
      await this.write(end)
      return this.offset
    } finally {
      await this.handle.close()
    }
  }

  /** Closes the file without finishing it; the caller deletes it. */
  async abort(): Promise<void> {
    await this.handle.close().catch(() => {})
  }
}
