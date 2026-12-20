import { crc32, deflateSync } from 'node:zlib'
import { LauncherError } from '../shared/LauncherError'

/** Square sizes a drawn texture may have. Minecraft item and block textures are 16 px. */
export const TEXTURE_SIZES = [16, 32, 64]
const COLOR = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const MAX_COLORS = 64

/** Pixel art as the assistant writes it: one character per pixel, `.` for transparent. */
export interface PixelArt {
  palette: Record<string, string>
  rows: string[]
}

export interface Image {
  width: number
  height: number
  /** Four bytes per pixel: red, green, blue, alpha. */
  rgba: Buffer
}

function invalid(message: string): LauncherError {
  return new LauncherError('TEXTURE_INVALID', message)
}

/** Pixels from rows of palette characters. Every row must be as long as there are rows. */
export function pixels(art: PixelArt): Image {
  const size = art.rows.length
  if (!TEXTURE_SIZES.includes(size))
    throw invalid(
      'Tekstura musi być kwadratem 16, 32 albo 64 px: tyle samo wierszy co znaków w każdym wierszu.'
    )
  const entries = Object.entries(art.palette)
  if (entries.length === 0 || entries.length > MAX_COLORS)
    throw invalid(`Paleta musi mieć od 1 do ${MAX_COLORS} kolorów.`)
  const colors = new Map<string, number[]>()
  for (const [key, value] of entries) {
    if ([...key].length !== 1 || key === '.' || /\s/.test(key))
      throw invalid(`Klucz palety "${key}" musi być jednym znakiem innym niż spacja i kropka.`)
    const hex = COLOR.exec(value)?.[1]
    if (!hex) throw invalid(`Kolor "${value}" musi mieć postać #RRGGBB albo #RRGGBBAA.`)
    colors.set(
      key,
      [0, 2, 4, 6].map((at) => (at < hex.length ? parseInt(hex.slice(at, at + 2), 16) : 255))
    )
  }
  const rgba = Buffer.alloc(size * size * 4)
  art.rows.forEach((row, y) => {
    const characters = [...row]
    if (characters.length !== size)
      throw invalid(`Wiersz ${y + 1} ma ${characters.length} znaków zamiast ${size}.`)
    characters.forEach((character, x) => {
      const color = character === '.' ? [0, 0, 0, 0] : colors.get(character)
      if (!color) throw invalid(`Znak "${character}" w wierszu ${y + 1} nie jest w palecie.`)
      rgba.set(color, (y * size + x) * 4)
    })
  })
  return { width: size, height: size, rgba }
}

/** Nearest-neighbour enlargement, so a 16 px texture is readable in a preview. */
export function enlarge(image: Image, factor: number): Image {
  const width = image.width * factor
  const height = image.height * factor
  const rgba = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = ((Math.floor(y / factor) * image.width + Math.floor(x / factor)) * 4) | 0
      image.rgba.copy(rgba, (y * width + x) * 4, from, from + 4)
    }
  return { width, height, rgba }
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, checksum])
}

/** A PNG file (8-bit RGBA, no filtering) for the pixels. */
export function encodePng(image: Image): Buffer {
  const stride = image.width * 4
  const raw = Buffer.alloc((stride + 1) * image.height)
  for (let y = 0; y < image.height; y++)
    image.rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(image.width, 0)
  header.writeUInt32BE(image.height, 4)
  header[8] = 8 // bits per channel
  header[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}
