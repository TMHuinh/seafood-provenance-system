/// <reference types="vite/client" />

declare module 'vuestic-ui/css'

interface ImportMetaEnv {
  readonly VITE_API_URL: string
  readonly VITE_PUBLIC_WEB_ORIGIN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
