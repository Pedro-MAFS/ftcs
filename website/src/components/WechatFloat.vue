<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue'
import { siteConfig } from '../config/site'
import { withBase } from '../lib/base'
import { useWechatModal } from '../composables/useWechatModal'

const { isOpen, modalHeading, modalSubtext, openWechatModal, closeWechatModal } =
  useWechatModal()

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && isOpen.value) {
    closeWechatModal()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <button
    type="button"
    class="wechat-fab"
    aria-label="微信扫码咨询或领取体验额度"
    @click="openWechatModal()"
  >
    <img
      :src="withBase(siteConfig.iconPath)"
      alt=""
      class="wechat-fab__icon"
      width="28"
      height="28"
    />
    <span class="wechat-fab__text">
      <strong>加微信咨询</strong>
      <small>领额度 · 私有化</small>
    </span>
  </button>

  <div
    v-if="isOpen"
    class="wechat-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="modalHeading"
    @click.self="closeWechatModal"
  >
    <div class="wechat-modal__card">
      <button
        type="button"
        class="wechat-modal__close"
        aria-label="关闭二维码弹窗"
        @click="closeWechatModal"
      >
        ×
      </button>
      <img
        :src="withBase(siteConfig.iconPath)"
        alt="FTCS 贸贸"
        class="wechat-modal__mascot"
        width="56"
        height="56"
      />
      <h3>{{ modalHeading }}</h3>
      <p class="wechat-modal__sub">{{ modalSubtext }}</p>
      <div class="wechat-modal__qr">
        <img
          :src="withBase(siteConfig.wechatQr)"
          alt="FTCS 开发者微信二维码"
          width="888"
          height="1131"
        />
      </div>
      <p v-if="siteConfig.phone" class="wechat-modal__phone">
        手机 / 微信同号：<strong>{{ siteConfig.phone }}</strong>
      </p>
    </div>
  </div>
</template>
