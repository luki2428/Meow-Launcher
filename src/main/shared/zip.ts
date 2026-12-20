import { open as openFile, stat, type FileHandle } from 'node:fs/promises'
import { crc32, inflateRawSync } from 'node:zlib'
import { open, readAllEntries } from '@xmcl/unzip'

export type ZipEntry = Awaited<ReturnType<typeof readAllEntries>>[number]

export interface Archive {
  /** Every file entry (folders left out). */
  readonly entries: ZipEntry[]
  /** The entry's bytes, refused above `max`; checked against the stored size and CRC. */
  read(entry: ZipEntry, max: number): Promise<Buffer>
  close(): Promise<void>
}

/**
 * Opens a ZIP (JAR, .mrpack) to list and read entries. The directory comes from @xmcl/unzip;
 * the bytes are read straight from the file and inflated with zlib, because yauzl's entry streams
 * can stall on larger entries under some Node versions. Nothing is extracted to disk.
 */
export async function openArchive(path: string): Promise<Archive> {
  const zip = await open(path, { lazyEntries: true, autoClose: false })
  let entries: ZipEntry[]
  try {
    entries = (await readAllEntries(zip)).filter((entry) => !entry.fileName.endsWith('/'))
  } finally {
    zip.close()
  }
  const size = (await stat(path)).size
  const handle: FileHandle = await openFile(path, 'r')
  return {
    entries,
    async read(entry, max) {
      if (entry.uncompressedSize > max) throw new Error('Entry too large')
      // Never trust the stored sizes for an allocation: deflate barely grows data, stored data
      // must match exactly, and nothing can be larger than the archive itself.
      if (
        entry.compressedSize > size ||
        entry.compressedSize >
          entry.uncompressedSize + Math.ceil(entry.uncompressedSize / 1000) + 1024 ||
        (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize)
      )
        throw new Error('Implausible entry size')
      if (entry.generalPurposeBitFlag & 0x1) throw new Error('Encrypted entry')
      if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)
        throw new Error('Unsupported compression')
      const header = Buffer.alloc(30)
      await handle.read(header, 0, 30, entry.relativeOffsetOfLocalHeader)
      if (header.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid local header')
      const start =
        entry.relativeOffsetOfLocalHeader + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
      const data = Buffer.alloc(entry.compressedSize)
      const { bytesRead } = await handle.read(data, 0, data.length, start)
      if (bytesRead !== data.length) throw new Error('Truncated entry')
      const bytes =
        entry.compressionMethod === 0
          ? data
          : inflateRawSync(data, { maxOutputLength: Math.max(1, entry.uncompressedSize) })
      if (bytes.length !== entry.uncompressedSize || crc32(bytes) >>> 0 !== entry.crc32 >>> 0)
        throw new Error('Corrupt entry')
      return bytes
    },
    close: () => handle.close()
  }
}
