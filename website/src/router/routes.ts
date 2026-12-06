import type { RouteRecordRaw } from 'vue-router'
import HomeView from '../views/HomeView.vue'
import CaseStudyView from '../views/CaseStudyView.vue'
import DocsIndexView from '../views/DocsIndexView.vue'
import DocView from '../views/DocView.vue'
import DownloadView from '../views/DownloadView.vue'
import ChangelogView from '../views/ChangelogView.vue'
import { docsIndex } from '../content/docs-index'

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/cases/product-to-outreach', name: 'case-study', component: CaseStudyView },
  { path: '/docs', name: 'docs', component: DocsIndexView },
  { path: '/docs/:slug', name: 'doc', component: DocView, props: true },
  { path: '/download', name: 'download', component: DownloadView },
  { path: '/changelog', name: 'changelog', component: ChangelogView },
  {
    // 若生产 Nginx 未配置 $uri/ 目录索引而将 /deck 或 /deck/ 回退至 SPA 根壳，则自动跳往静态 PPT 入口
    path: '/deck',
    name: 'deck-redirect',
    component: { render: () => null },
    beforeEnter() {
      if (typeof window !== 'undefined') {
        const hash = window.location.hash || ''
        window.location.replace(`/deck/index.html${hash}`)
      }
      return false
    },
  },
]

/** SSG 预渲染路径（含动态文档页） */
export function ssgRoutes(): string[] {
  return [
    '/',
    '/cases/product-to-outreach',
    '/download',
    '/changelog',
    '/docs',
    ...docsIndex.map((d) => `/docs/${d.slug}`),
  ]
}
