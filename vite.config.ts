import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { attachNearby } from './scripts/nearby.mjs'

export default defineConfig({
  base: './',
  plugins: [
    viteSingleFile(),
    {
      name: 'skyorigin-local-discovery',
      configureServer(server) {
        attachNearby(server.httpServer)
      },
      configurePreviewServer(server) {
        attachNearby(server.httpServer)
      },
    },
  ],
  // Published archives live beside the single-file build. Keep prior releases available.
  build: { target: 'es2022', assetsInlineLimit: 30 * 1024 * 1024, emptyOutDir: false },
})
