import { defineConfig } from 'vite'
import { build as bundle } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { attachNearby } from './scripts/nearby.mjs'

export default defineConfig({
  base: './',
  plugins: [
    viteSingleFile(),
    {
      name: 'skyorigin-offline-reader',
      async writeBundle(options) {
        const source = await readFile('public/reader.html', 'utf8')
        const tag = /<script type="module">([\s\S]+?)<\/script>/
        const script = source.match(tag)?.[1]
        if (!script || !options.dir) throw Error('Missing standalone reader entry')
        const result = await bundle({
          stdin: { contents: script, resolveDir: resolve('public'), sourcefile: 'reader.js' },
          bundle: true,
          platform: 'browser',
          target: 'es2022',
          format: 'esm',
          write: false,
          minify: true,
          legalComments: 'inline',
        })
        await writeFile(
          resolve(options.dir, 'reader.html'),
          source.replace(tag, () => '<script type="module">' + result.outputFiles[0].text + '</script>'),
        )
      },
    },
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
