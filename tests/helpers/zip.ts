// Minimal ZIP writer for fixtures: valid CRCs, local headers and central directory, entries
// stored as they are or deflated like in real JARs.
import { deflateRawSync } from 'node:zlib'

function crc32(body: Buffer): number {
  let crc = 0xffffffff
  for (const byte of body) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** A ZIP (or JAR, .mrpack) with the given entries, stored or (compress) deflated. */
export function zip(
  entries: Record<string, string | Buffer>,
  options: { compress?: boolean } = {}
): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const plain = Buffer.isBuffer(content) ? content : Buffer.from(content)
    const body = options.compress ? deflateRawSync(plain) : plain
    const method = options.compress ? 8 : 0
    const filename = Buffer.from(name)
    const crc = crc32(plain)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(plain.length, 22)
    local.writeUInt16LE(filename.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(plain.length, 24)
    central.writeUInt16LE(filename.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, filename, body)
    centrals.push(central, filename)
    offset += local.length + filename.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

/** A NeoForge mod JAR declaring the given id, name, version and licence. */
export function neoForgeJar(options: {
  id: string
  name?: string
  version?: string
  license?: string
  extra?: string
  dependencies?: { modId: string; side: 'BOTH' | 'CLIENT' | 'SERVER'; type?: string }[]
}): Buffer {
  const toml = [
    'modLoader="javafml"',
    'loaderVersion="[1,)"',
    ...(options.license ? [`license="${options.license}"`] : []),
    '[[mods]]',
    `modId="${options.id}"`,
    `version="${options.version ?? '1.0.0'}"`,
    `displayName="${options.name ?? options.id}"`,
    ...(options.dependencies ?? []).flatMap((dependency) => [
      `[[dependencies.${options.id}]]`,
      `modId = "${dependency.modId}"`,
      `type = "${dependency.type ?? 'required'}"`,
      'versionRange = "[1,)"',
      'ordering = "NONE"',
      `side = "${dependency.side}"`
    ])
  ].join('\n')
  return zip({
    'META-INF/neoforge.mods.toml': toml,
    [`${options.id}/Marker.class`]: options.extra ?? options.id
  })
}
