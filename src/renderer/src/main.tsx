import './styles/fonts'
import './styles/global.scss'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

async function start(): Promise<void> {
  // Browser preview only: Electron always provides window.launcher through the preload.
  if (import.meta.env.DEV && !window.launcher) {
    const { installMockLauncher } = await import('./mock/mockLauncher')
    installMockLauncher()
  }
  await preloadFonts()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

/** Local fonts load in milliseconds; waiting for them avoids a flash of the fallback font. */
async function preloadFonts(): Promise<void> {
  const faces = [
    '600 16px "Pixelify Sans"',
    '400 14px "Plus Jakarta Sans"',
    '600 14px "Plus Jakarta Sans"',
    '700 14px "Plus Jakarta Sans"',
    '800 14px "Plus Jakarta Sans"',
    '500 12px "JetBrains Mono"'
  ]
  await Promise.race([
    Promise.allSettled(faces.map((face) => document.fonts.load(face, 'aąę'))),
    new Promise((resolve) => setTimeout(resolve, 800))
  ])
}

void start()
