import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  // Published archives live beside the single-file build. Keep prior releases available.
  build: { target: 'es2022', assetsInlineLimit: 30 * 1024 * 1024, emptyOutDir: false },
})
