import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import type { ViteSSGOptions } from 'vite-ssg'

/**
 * 让独立静态演示页 /deck、/deck/ 与 /deck/index.html 在 dev 与 preview 下均直接返回 PPT HTML，
 * 避免被 Vite SPA fallback 拦截成 Vue 根壳导致空白。
 */
function serveDeckIndexPlugin(): Plugin {
  const rootDir = fileURLToPath(new URL('.', import.meta.url))

  const createHandler = (htmlPath: string) => (
    req: { url?: string },
    res: {
      statusCode: number
      setHeader: (k: string, v: string) => void
      end: (body?: string) => void
    },
    next: () => void,
  ) => {
    const url = req.url || ''
    const [pathname, search = ''] = url.split('?')
    if (pathname === '/deck') {
      res.statusCode = 302
      res.setHeader('Location', `/deck/${search ? `?${search}` : ''}`)
      res.end()
      return
    }
    if (pathname === '/deck/' || pathname === '/deck/index.html') {
      if (fs.existsSync(htmlPath)) {
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(fs.readFileSync(htmlPath, 'utf-8'))
        return
      }
    }
    next()
  }

  return {
    name: 'serve-deck-index',
    configureServer(server) {
      server.middlewares.use(
        createHandler(path.join(rootDir, 'public', 'deck', 'index.html')),
      )
    },
    configurePreviewServer(server) {
      server.middlewares.use(
        createHandler(path.join(rootDir, 'dist', 'deck', 'index.html')),
      )
    },
  }
}

/**
 * 线上挂在 https://ftcs.ai-utills.com/（站点根）。本地开发：http://localhost:5173/
 */
export default defineConfig({
  base: '/',
  plugins: [serveDeckIndexPlugin(), vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  ssgOptions: {
    script: 'async',
    formatting: 'none',
    /** nested：/download → download/index.html，兼容 try_files $uri $uri/ */
    dirStyle: 'nested',
    /** 预渲染全部营销页与文档（动态路由需显式列出） */
    includedRoutes() {
      return [
        '/',
        '/cases/product-to-outreach',
        '/download',
        '/changelog',
        '/docs',
        '/docs/getting-started',
        '/docs/install',
        '/docs/workflow',
        '/docs/faq',
        '/docs/places-api-key',
        '/docs/hunter-api-key',
      ]
    },
  } satisfies ViteSSGOptions,
})
