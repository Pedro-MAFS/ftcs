import { ref } from 'vue'

const isOpen = ref(false)
const modalHeading = ref('微信扫码 · 联系开发者')
const modalSubtext = ref('领官方通道体验额度 · 1 对 1 实机演示 · 企业私有化咨询')

export function useWechatModal() {
  function openWechatModal(heading?: string, subtext?: string) {
    if (heading) modalHeading.value = heading
    else modalHeading.value = '微信扫码 · 联系开发者'

    if (subtext) modalSubtext.value = subtext
    else modalSubtext.value = '领官方通道体验额度 · 1 对 1 实机演示 · 企业私有化咨询'

    isOpen.value = true
  }

  function closeWechatModal() {
    isOpen.value = false
  }

  return {
    isOpen,
    modalHeading,
    modalSubtext,
    openWechatModal,
    closeWechatModal,
  }
}
