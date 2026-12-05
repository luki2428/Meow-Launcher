import { useEffect, useState } from 'react'
import type { LauncherAccount } from '../../../shared/types'
import steveHead from '../assets/steve-head.svg'
import { api } from '../lib/launcher'
import style from './Avatar.module.scss'

const heads = new Map<string, string>()

/** Cuts the 8×8 face (plus hat layer) out of a 64×64 skin and scales it without smoothing. */
function faceFromSkin(skin: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => {
      if (image.width !== 64 || ![32, 64].includes(image.height)) return resolve(null)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const context = canvas.getContext('2d')
      if (!context) return resolve(null)
      context.imageSmoothingEnabled = false
      context.drawImage(image, 8, 8, 8, 8, 0, 0, 64, 64)
      context.drawImage(image, 40, 8, 8, 8, 0, 0, 64, 64)
      resolve(canvas.toDataURL('image/png'))
    }
    image.onerror = () => resolve(null)
    image.src = skin
  })
}

/** Player head: the real skin for Microsoft accounts, Steve otherwise. */
export function Avatar({
  account,
  size = 40
}: {
  account: LauncherAccount | null
  size?: number
}): React.JSX.Element {
  const id = account?.type === 'microsoft' ? account.id : null
  // Bumped when a skin arrives; the face itself lives in the module cache.
  const [, setLoaded] = useState(0)
  const head = id ? heads.get(id) : undefined

  useEffect(() => {
    if (!id || heads.has(id)) return
    let cancelled = false
    void api()
      .accounts.skin(id)
      .then(async (result) => {
        if (!result.ok || !result.data) return
        const face = await faceFromSkin(result.data)
        if (!face) return
        heads.set(id, face)
        if (!cancelled) setLoaded((count) => count + 1)
      })
      .catch(() => {
        // Offline: keep Steve.
      })
    return () => {
      cancelled = true
    }
  }, [id])

  return (
    <img
      className={style.avatar}
      src={head ?? steveHead}
      alt=""
      width={size}
      height={size}
      style={{ borderRadius: Math.round(size / 5) }}
    />
  )
}

/** Head for a nick from the server list. Hue shifts so different players look different. */
export function PlayerHead({
  name,
  size = 24
}: {
  name: string
  size?: number
}): React.JSX.Element {
  let hash = 0
  for (const character of name) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return (
    <img
      className={style.avatar}
      src={steveHead}
      alt=""
      width={size}
      height={size}
      style={{ filter: `hue-rotate(${Math.abs(hash) % 360}deg)`, borderRadius: 4 }}
    />
  )
}
