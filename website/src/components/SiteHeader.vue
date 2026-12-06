<script setup lang="ts">
import { siteConfig } from '../config/site'
import { withBase } from '../lib/base'
</script>

<template>
  <header class="site-header">
    <div class="container site-header__inner">
      <div class="brand">
        <RouterLink class="brand__product" to="/" aria-label="FTCS 外贸获客首页">
          <img
            :src="withBase(siteConfig.iconPath)"
            alt=""
            class="brand__logo"
            width="32"
            height="32"
          />
          <span class="brand__name">{{ siteConfig.brand }}</span>
          <span class="brand__sub">外贸获客</span>
        </RouterLink>
      </div>
      <nav class="nav" aria-label="主导航">
        <RouterLink :to="{ path: '/', hash: '#showcase' }">实机界面</RouterLink>
        <RouterLink :to="{ path: '/', hash: '#pricing' }">收费与部署</RouterLink>
        <RouterLink class="nav--page" to="/cases/product-to-outreach">使用案例</RouterLink>
        <RouterLink class="nav--page nav-guide" to="/docs">使用指南</RouterLink>
        <RouterLink class="nav__cta" to="/download">下载桌面版</RouterLink>
      </nav>
    </div>
  </header>
</template>
