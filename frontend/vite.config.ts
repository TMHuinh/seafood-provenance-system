import { fileURLToPath, URL } from 'node:url'

import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  if (mode === 'android') {
    const env = loadEnv(mode, process.cwd())
    for (const key of ['VITE_API_URL', 'VITE_PUBLIC_WEB_ORIGIN']) {
      const value = env[key]
      const url = URL.parse(value ?? '')
      if (
        !url ||
        url.protocol !== 'https:' ||
        url.origin !== value ||
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ) {
        throw new Error(`${key} must be a non-localhost HTTPS origin without a trailing slash for Android.`)
      }
    }
  }

  return {
    optimizeDeps: {
      include: ['@pdf-lib/fontkit', 'pdf-lib'],
    },
    plugins: [vue()],
    build: mode === 'android' ? { outDir: 'dist-android' } : undefined,
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    // Bổ sung cấu hình server cho Docker tại đây
    server: {
      host: '0.0.0.0', // Giúp Docker map port ra máy host
      watch: {
        usePolling: true, // Kích hoạt Polling để nhận diện file thay đổi trên Windows
      },
    },
  }
})