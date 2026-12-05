import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'

export default defineConfig(({ mode }) => ({
  main: {
    build: {
      rollupOptions: {
        output: { interop: 'auto' }
      }
    },
    define: {
      'import.meta.env.MAIN_VITE_MICROSOFT_CLIENT_ID': JSON.stringify(
        loadEnv(mode, process.cwd(), '').MICROSOFT_CLIENT_ID || ''
      )
    }
  },
  preload: {},
  renderer: {
    build: {
      minify: true,
      // The CSP allows fonts only from 'self', so they must stay files, never data: URLs.
      assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/i.test(file) ? false : undefined)
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        styles: resolve('src/renderer/src/styles')
      }
    },
    plugins: [react()]
  }
}))
