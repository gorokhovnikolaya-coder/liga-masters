import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))

export default defineConfig(({ mode }) => {
  const { LIGA_API_PORT = '3000' } = loadEnv(mode, projectRoot, 'LIGA_')

  return {
    root: fileURLToPath(new URL('./', import.meta.url)),
    envDir: projectRoot,
    base: '/admin/',
    plugins: [react()],
    build: {
      outDir: fileURLToPath(new URL('../dist/admin', import.meta.url)),
      emptyOutDir: true,
    },
    server: {
      proxy: {
        '/api/v1/admin': 'http://127.0.0.1:' + LIGA_API_PORT,
      },
    },
  }
})
