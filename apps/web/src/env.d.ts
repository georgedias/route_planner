/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_MODE?: 'local' | 'hosted'
  readonly VITE_API_BASE_URL?: string
  readonly VITE_WEB_ANALYTICS_ENABLED?: string
  readonly VITE_CLOUDFLARE_ANALYTICS_TOKEN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
