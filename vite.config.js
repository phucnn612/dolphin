import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

import { createReadStream, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

// Tesseract loads its dictionaries by language code, with fixed filenames.
// Only expose the two selected models and the LSTM engine, on this origin.
const resolve = createRequire(import.meta.url).resolve
const ocrAssets = new Map([
  ['worker.min.js', resolve('tesseract.js/dist/worker.min.js')],
  ['tesseract-core-lstm.wasm.js', resolve('tesseract.js-core/tesseract-core-lstm.wasm.js')],
  ...['vie', 'eng'].map(code => [code + '.traineddata.gz',
    resolve('@tesseract.js-data/' + code + '/4.0.0_best_int/' + code + '.traineddata.gz')]),
])
const localOcr = {
  name: 'local-ocr-assets',
  configureServer(server) {
    server.middlewares.use('/ocr/', (req, res, next) => {
      const name = req.url.slice(1).split('?')[0]
      const path = ocrAssets.get(name)
      if (!path) return next()
      res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'application/gzip')
      createReadStream(path).on('error', next).pipe(res)
    })
  },
  generateBundle() {
    for (const [name, path] of ocrAssets) {
      this.emitFile({ type: 'asset', fileName: 'ocr/' + name, source: readFileSync(path) })
    }
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localOcr],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
