<script setup lang="ts">
import { computed } from 'vue'
import { siteConfig, seoCopy, type DownloadMirror } from '../config/site'
import { withBase } from '../lib/base'
import { usePageSeo } from '../composables/usePageSeo'

const visibleDownloads = computed(() =>
  siteConfig.downloads.filter((item) => !item.hidden),
)

usePageSeo({
  title: seoCopy.download.title,
  description: seoCopy.download.description,
  absoluteTitle: true,
  path: seoCopy.download.path,
})

function isReady(url: string): boolean {
  return Boolean(url && url.trim())
}

function hasAnyMirror(mirrors: DownloadMirror[]): boolean {
  return mirrors.some((m) => isReady(m.url))
}
</script>

<template>
  <div>
    <header class="page-head">
      <div class="container">
        <h1>下载外贸获客桌面智能体</h1>
        <p>
          FTCS 是运行在 Windows 上的外贸工作台。你可以用当地语言搜索海外买家、审核开发信、翻译来信和草稿，也可以搭建独立站，结合 Google 搜索表现查看每日优化建议。
        </p>
        <p>
          <RouterLink to="/">← 返回了解外贸获客智能体</RouterLink>
        </p>
      </div>
    </header>

    <div class="container download-layout">
      <div class="download-main">
        <div class="download-meta">
          <span>当前版本 v{{ siteConfig.version }}</span>
          <span>平台：Windows 10 / 11（64位）</span>
          <RouterLink to="/changelog">发布日志</RouterLink>
        </div>

        <p v-if="siteConfig.downloadTip" class="download-tip">
          {{ siteConfig.downloadTip }}
        </p>

        <div class="download-list">
          <article
            v-for="item in visibleDownloads"
            :key="item.id"
            class="download-card"
          >
            <div class="download-card__info">
              <h2>{{ item.label }}</h2>
              <p>
                {{ item.filename }}
                <template v-if="item.note"> · {{ item.note }}</template>
              </p>
              <p v-if="!hasAnyMirror(item.mirrors)" class="download-hint">
                下载链接稍后公布。需要安装包请联系
                <a v-if="siteConfig.email" :href="`mailto:${siteConfig.email}`">{{
                  siteConfig.email
                }}</a>
                <template v-else>官方客服</template>
                。
              </p>
            </div>
            <div class="download-card__actions">
              <template v-for="mirror in item.mirrors" :key="mirror.id">
                <a
                  v-if="isReady(mirror.url)"
                  class="btn"
                  :class="mirror.primary ? 'btn-primary' : 'btn-secondary'"
                  :href="mirror.url"
                  :download="item.filename"
                  rel="noopener noreferrer"
                >
                  <span>{{ mirror.label }}</span>
                  <span v-if="mirror.badge" class="download-badge">{{
                    mirror.badge
                  }}</span>
                </a>
                <button
                  v-else
                  type="button"
                  class="btn"
                  :class="mirror.primary ? 'btn-primary' : 'btn-secondary'"
                  disabled
                >
                  <span>{{ mirror.label }}</span>
                  <span v-if="mirror.badge" class="download-badge">{{
                    mirror.badge
                  }}</span>
                </button>
              </template>
            </div>
          </article>
        </div>

        <section class="download-steps" aria-label="安装后三步跑通">
          <h3>下载后 3 步跑出第一批精准买家</h3>
          <div class="download-steps__grid">
            <article>
              <span>01</span>
              <h4>一键安装与准备环境</h4>
              <p>运行安装包后，按应用内引导一键完成本机运行环境准备，所有业务资料留在本机硬盘。</p>
            </article>
            <article>
              <span>02</span>
              <h4>选择通道模式</h4>
              <p>推荐<strong>官方通道</strong>（内置大模型、搜索、地图与 Hunter，零配置按量付费）；也可切换 <strong>BYOK 免费自配</strong>。</p>
            </article>
            <article>
              <span>03</span>
              <h4>导入官网 / 说明书开跑</h4>
              <p>从官网、Office 文档或 PDF 生成产品画像，按目标市场扩展搜索词、寻找买家。</p>
            </article>
          </div>
        </section>

        <p class="muted download-prereq">
          相关文档：
          <RouterLink to="/docs/getting-started">快速开始</RouterLink> ·
          <RouterLink to="/docs/install">安装说明</RouterLink> ·
          <RouterLink to="/cases/product-to-outreach">完整操作案例</RouterLink> ·
          <RouterLink :to="{ path: '/', hash: '#pricing' }">收费与私有化说明</RouterLink>
        </p>
      </div>

      <aside class="download-aside">
        <div class="download-qr-card">
          <span class="download-qr-badge">安装答疑 · 体验额度</span>
          <h3>下载或上手遇到问题？</h3>
          <p>扫码添加开发者微信，领取官方通道体验额度，或咨询外贸工厂私有化部署方案。</p>
          <div class="download-qr-img">
            <img
              :src="withBase(siteConfig.wechatQr)"
              alt="FTCS 开发者微信二维码"
              width="888"
              height="1131"
            />
          </div>
          <p v-if="siteConfig.phone" class="download-qr-phone">
            手机 / 微信：<strong>{{ siteConfig.phone }}</strong>
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>
