<script setup lang="ts">
import { ref, computed } from 'vue'
import { casePath, caseAsset, caseSteps, startFaqs } from '../content/case-study'
import { siteConfig, seoCopy } from '../config/site'
import { withBase } from '../lib/base'
import { usePageSeo } from '../composables/usePageSeo'
import { useFaqJsonLd } from '../composables/useJsonLd'
import { useWechatModal } from '../composables/useWechatModal'

usePageSeo({ ...seoCopy.home, absoluteTitle: true })
useFaqJsonLd(startFaqs.map((item, i) => ({ ...item, id: `start-${i}` })), '/')

const { openWechatModal } = useWechatModal()

interface ShowcaseImage {
  label: string
  src: string
  alt: string
}

interface ShowcaseTab {
  id: string
  tab: string
  badge: string
  title: string
  desc: string
  bullets: string[]
  images: ShowcaseImage[]
}

const showcaseTabs: ShowcaseTab[] = [
  {
    id: 'daily',
    tab: '今日工作与定时',
    badge: 'v0.6.6 新特性',
    title: '晚上挂机自动获客，早上打开电脑直接看“今日工作”',
    desc: '在电脑托盘后台按定时计划完成获客探索与线索评分；次日 07:00 自动结合邮箱来信与待审草稿生成待办清单，一上班直达高优先商机。',
    bullets: [
      '23:00 夜间自动跑标准获客，不占白天谈单时间',
      '07:00 按商机优先级排序生成今日待办与依据',
      '一键直达「去邮件审核」「去线索库」，不再漏跟进',
    ],
    images: [
      {
        label: 'v0.6.6 首页实机界面',
        src: withBase('screenshots/ftcs-首页.png'),
        alt: 'FTCS v0.6.6 首页：今日工作建议与定时任务',
      },
    ],
  },
  {
    id: 'profile',
    tab: '资料与产品画像',
    badge: '读懂产品',
    title: '丢进官网与产品资料，AI 自动提炼可编辑“产品画像”',
    desc: '支持产品官网、文件夹与说明书文档，自动结构化拆解公司简介、认证资质、英文名、材料、应用场景与差异化卖点，确认后再展开搜索词。',
    bullets: [
      '每项卖点与认证资质均可人工修改，避免 AI 乱搜跑偏',
      '产品经验结构化沉淀在本机，新业务员第一天就能复用',
      '直接基于确认后的产品画像一键扩展多轮海外买家关键词',
    ],
    images: [
      {
        label: '可编辑产品画像',
        src: withBase('screenshots/ftcs-产品画像.png'),
        alt: 'FTCS 产品画像界面：自动提取资质与差异化卖点',
      },
      {
        label: '产品资料库',
        src: withBase('screenshots/ftcs-资料.png'),
        alt: 'FTCS 产品资料库：导入官网链接与多目录产品文档',
      },
    ],
  },
  {
    id: 'leads',
    tab: '探索与评分线索',
    badge: '精准筛选',
    title: '全网 + 社媒 + 地图多渠道自动探索，按 A/B/C 评分去重',
    desc: '自动访问潜在海外买家官网核对主营业务与渠道角色，按域名自动去重并输出匹配分数与合作切入点，让你优先打最有希望的 A 级买家。',
    bullets: [
      '支持全网搜索、社媒发现、地图发现多入口汇总同一线索库',
      '自动域名去重与高分筛选，告别手动翻网页、抠邮箱的苦力活',
      '打开企业详情即可看公司画像与匹配理由，决定先联系谁',
    ],
    images: [
      {
        label: '评分去重线索库',
        src: withBase('screenshots/ftcs-线索.png'),
        alt: 'FTCS 线索库：评分去重与 A/B/C 分级清单',
      },
      {
        label: '多渠道线索探索',
        src: withBase('screenshots/ftcs-线索探索.png'),
        alt: 'FTCS 多渠道探索界面：全网、社媒、地图发现',
      },
    ],
  },
  {
    id: 'email',
    tab: '定制开发信审核',
    badge: '人机把关',
    title: '一客一策起草开发信，人工审核修改后再发送',
    desc: '结合目标公司主营品类与我方卖点生成英文开发信草稿，支持同公司多收件人。绝不盲目群发垃圾邮件，把域名信誉牢牢握在自己手里。',
    bullets: [
      '英文正文配个性化依据，一眼核对引用信息是否准确',
      '支持公司通用邮箱与多联系人分别准备开发信草稿',
      '连接工作区邮箱后，审核通过即可直接点「通过并发送」',
    ],
    images: [
      {
        label: '开发信审核与发送',
        src: withBase('screenshots/ftcs-邮件.png'),
        alt: 'FTCS 开发信审核界面：定制草稿与人工把关',
      },
    ],
  },
  {
    id: 'inbox',
    tab: '微信式工作区邮箱',
    badge: 'v0.6.4 闭环',
    title: '像聊天软件一样管理外贸往来邮件，不再漏回询盘',
    desc: '接入企业邮箱或 Gmail，左侧按联系人聚合会话与未读提醒，右侧按时间线展示完整往来，支持引用客户询价直接附报价单回复。',
    bullets: [
      '与传统杂乱收件箱告别，同客户多封往来聚合为一条时间线',
      '从开发信发出到客户回信、报价跟进，全记录留在本机硬盘',
      '支持引用某条消息直接回复，重要询盘不埋没、不遗漏',
    ],
    images: [
      {
        label: '工作区即时通讯式邮箱',
        src: withBase('screenshots/ftcs-邮箱.png'),
        alt: 'FTCS 工作区邮箱：联系人列表与聊天式往来时间线',
      },
    ],
  },
  {
    id: 'site',
    tab: '一句话建独立站',
    badge: '被动承接',
    title: '发完开发信老外会查官网？用现有资料一句话建外贸独立站',
    desc: '无需花几万找外包，直接复用已录入的产品资料与卖点，通过对话生成、预览并发布英文外贸独立站，主动开发与自然流量双引擎运转。',
    bullets: [
      '复用已有产品画像与图片，符合海外买家浏览习惯',
      '改文案、上新品像聊天一样简单，随时配合新品节奏更新',
      '开发信附专业独立站提升信任度，长期沉淀海外搜索询盘',
    ],
    images: [
      {
        label: '独立站对话创建与发布',
        src: withBase('screenshots/ftcs-独立站.png'),
        alt: 'FTCS 独立站管理界面：一键预览、修改与发布',
      },
      {
        label: '外贸独立站成品效果',
        src: withBase('screenshots/独立站成品.png'),
        alt: 'FTCS 生成的外贸英文独立站成品页面',
      },
    ],
  },
]

const activeTabId = ref(showcaseTabs[0].id)
const activeSubIndex = ref(0)

const currentTab = computed(
  () => showcaseTabs.find((t) => t.id === activeTabId.value) ?? showcaseTabs[0],
)

const currentImage = computed(
  () => currentTab.value.images[activeSubIndex.value] ?? currentTab.value.images[0],
)

function selectTab(id: string) {
  activeTabId.value = id
  activeSubIndex.value = 0
}

const zoomModal = ref<{ src: string; caption: string } | null>(null)
function openZoom(src: string, caption: string) {
  zoomModal.value = { src, caption }
}
function closeZoom() {
  zoomModal.value = null
}

const sampleEvidences = [
  {
    src: withBase('cases/sample-feedback/reply.png'),
    caption: '① 窗帘轨道用户反馈：陆续收到多封海外买家回信（已脱敏）',
    label: '收到多封回信',
  },
  {
    src: withBase('cases/sample-feedback/inquiry.jpg'),
    caption: '② 海外买家英文询盘原件：询问样品价格、MOQ 并列出目标型号（已脱敏）',
    label: '询样品价、MOQ 与型号',
  },
  {
    src: withBase('cases/sample-feedback/sample-chat.png'),
    caption: '③ 用户后续跟进反馈：确认已向该买家安排寄样（已脱敏）',
    label: '确认安排寄样',
  },
  {
    src: withBase('cases/sample-feedback/logistics.png'),
    caption: '④ 样品发货订单与物流状态记录（已脱敏）',
    label: '样品订单记录',
  },
]

const channels = [
  { number: '01', title: '全网搜索', body: '从公开网页和企业官网，发现与你的产品高度相关的海外公司。' },
  { number: '02', title: '社媒发现', body: '从社媒公开搜索摘要寻找买家公司，再自动核对官网与业务方向。' },
  { number: '03', title: '地图发现', body: '按目标国家城市与品类寻找本地商户，补充区域性渠道线索。' },
]
</script>

<template>
  <div class="case-home">
    <!-- =====================================================
         Hero 首屏（精简导语 + 主次转化按钮清晰）
    ===================================================== -->
    <section class="hero hero--inverse case-hero">
      <div class="container case-hero__grid">
        <div class="hero__intro">
          <p class="hero__eyebrow">
            <span class="eyebrow-dot"></span>FTCS v{{ siteConfig.version }} · 本机外贸获客智能体
          </p>
          <h1 class="hero__brand">
            告别盲目开发，<br />用 AI 精准锁定<br class="hero-break" />全球买家。
          </h1>
          <p class="hero__lead">
            把产品官网或说明书交给跑在本机的外贸获客智能体：自动提炼产品画像、多渠道找买家并评分去重，起草有依据的开发信草稿；内置微信式工作区邮箱、「今日工作」建议与一句话建独立站，全流程由你审核拍板。
          </p>
          <div class="hero__actions">
            <RouterLink class="btn btn-primary" to="/download">
              免费下载 Windows 版 <span aria-hidden="true">↓</span>
            </RouterLink>
            <RouterLink class="btn btn-ghost" :to="casePath">
              看 2 分钟操作案例 <span aria-hidden="true">↗</span>
            </RouterLink>
          </div>
          <p class="hero-note">
            业务数据留在本机 · 官方通道零配置按量 · 人工审核草稿后再发信 ·
            <button
              type="button"
              class="hero-inline-link"
              @click="openWechatModal('微信扫码 · 领官方通道体验额度', '加开发者微信，领取体验额度或预约 1 对 1 实机演示')"
            >
              加微信领体验额度 →
            </button>
          </p>
        </div>

        <RouterLink :to="casePath" class="hero-evidence" aria-label="查看从产品官网到开发信草稿的操作案例">
          <div class="hero-evidence__top">
            <span><i></i> 实际操作 · 匿名案例</span>
            <span>02:14 <span aria-hidden="true">↗</span></span>
          </div>
          <div class="hero-evidence__image">
            <img
              :src="caseAsset('04-scored-leads.jpg')"
              alt="实际录屏中的线索库与评分去重结果"
              width="1920"
              height="1080"
              fetchpriority="high"
            />
          </div>
          <div class="hero-evidence__bottom">
            <span class="play-symbol" aria-hidden="true">▶</span>
            <div>
              <strong>从一个产品官网开始</strong>
              <p>看搜索方向，如何变成带评分的可跟进企业线索。</p>
            </div>
          </div>
          <div class="hero-evidence__stats">
            <div><strong>86<span> 条</span></strong><small>去重后保留记录</small></div>
            <div><strong>10<span> 条</span></strong><small>系统 A 级线索</small></div>
            <div><strong>1<span> 家</span></strong><small>完成草稿审核</small></div>
          </div>
          <p class="evidence-footnote">本次累计线索库结果，非单轮新增或效果保证。</p>
        </RouterLink>
      </div>
    </section>

    <!-- =====================================================
         Section 2 · v0.6.6 实机界面一览（交互 Tab 展示全套新截图）
    ===================================================== -->
    <section id="showcase" class="section showcase-section">
      <div class="container">
        <div class="section__head section__head--split">
          <div>
            <p class="section__eyebrow">v{{ siteConfig.version }} 实机界面一览</p>
            <h2 class="section__title">不止找线索，是一整套跑在本机的外贸工作台。</h2>
          </div>
          <p class="section__desc">
            点击切换真实软件界面，所有截图来自最新版本实机运行（点击大图可放大查看）。
          </p>
        </div>

        <div class="showcase-tabs" role="tablist" aria-label="产品界面功能切换">
          <button
            v-for="item in showcaseTabs"
            :key="item.id"
            type="button"
            role="tab"
            class="showcase-tab"
            :class="{ 'is-active': item.id === activeTabId }"
            :aria-selected="item.id === activeTabId"
            @click="selectTab(item.id)"
          >
            {{ item.tab }}
          </button>
        </div>

        <div class="showcase-panel">
          <div class="showcase-copy">
            <span class="showcase-badge">{{ currentTab.badge }}</span>
            <h3>{{ currentTab.title }}</h3>
            <p class="showcase-desc">{{ currentTab.desc }}</p>
            <ul class="showcase-bullets">
              <li v-for="b in currentTab.bullets" :key="b">{{ b }}</li>
            </ul>

            <div v-if="currentTab.images.length > 1" class="showcase-subswitch">
              <button
                v-for="(img, idx) in currentTab.images"
                :key="img.src"
                type="button"
                class="subswitch-btn"
                :class="{ 'is-active': idx === activeSubIndex }"
                @click="activeSubIndex = idx"
              >
                {{ img.label }}
              </button>
            </div>
          </div>

          <figure
            class="showcase-frame"
            @click="openZoom(currentImage.src, `${currentTab.tab} · ${currentImage.label}`)"
          >
            <div class="showcase-frame__bar">
              <span><i></i><i></i><i></i></span>
              <small>{{ currentImage.label }}</small>
              <em>点击放大</em>
            </div>
            <img
              :src="currentImage.src"
              :alt="currentImage.alt"
              width="2558"
              height="1600"
              loading="lazy"
            />
          </figure>
        </div>
      </div>
    </section>

    <!-- =====================================================
         Section 3 · 真实用户反馈进展（窗帘轨道寄样实证）
    ===================================================== -->
    <section id="user-feedback" class="section section--soft feedback-section">
      <div class="container">
        <div class="section__head section__head--split">
          <div>
            <p class="section__eyebrow">真实用户进展反馈</p>
            <h2 class="section__title">用 FTCS 找到的海外客户，已推进到寄出样品。</h2>
          </div>
          <p class="section__desc">
            窗帘轨道行业用户真实反馈（已脱敏）：从收到多封回信，到买家明确询问样品价、起订量与型号清单，最终推进至寄样发货。
          </p>
        </div>

        <div class="feedback-steps">
          <div class="feedback-step">
            <span>01</span>
            <div>
              <strong>收到多封海外买家回信</strong>
              <p>使用 FTCS 找到目标买家并跟进后，陆续收到客户回复</p>
            </div>
          </div>
          <div class="feedback-step">
            <span>02</span>
            <div>
              <strong>买家问样品价、MOQ 与型号</strong>
              <p>英文询盘直接列出所需轨道型号、配件及起订量需求</p>
            </div>
          </div>
          <div class="feedback-step feedback-step--accent">
            <span>03</span>
            <div>
              <strong>样品订单顺利寄出</strong>
              <p>从陌生开发信推进到实质样品单与物流发货</p>
            </div>
          </div>
        </div>

        <div class="feedback-gallery">
          <figure
            v-for="ev in sampleEvidences"
            :key="ev.src"
            class="feedback-card"
            @click="openZoom(ev.src, ev.caption)"
          >
            <div class="feedback-card__img">
              <img :src="ev.src" :alt="ev.caption" loading="lazy" />
            </div>
            <figcaption>
              <span>{{ ev.label }}</span>
              <em>放大</em>
            </figcaption>
          </figure>
        </div>
        <p class="small-note">
          * 客观说明：以上为真实用户自行脱敏反馈，仅展示“找到客户 → 收到具体询盘 → 寄出样品”的真实链路，不构成对任何行业回复率或大货成交的承诺。
        </p>
      </div>
    </section>

    <!-- =====================================================
         Section 4 · 五步闭环与三大发现入口（保留原案例链路，更新准确说明）
    ===================================================== -->
    <section id="pipeline" class="section">
      <div class="container">
        <div class="section__head section__head--split">
          <div>
            <p class="section__eyebrow">产品 → 画像 → 企业 → 开发信</p>
            <h2 class="section__title">五步，把产品资料变成下一步行动。</h2>
          </div>
          <p class="section__desc">
            AI 负责整理、找客与起草，<br />你把握方向、把关发信与谈单。
          </p>
        </div>

        <div class="workflow-list">
          <RouterLink
            v-for="(step, i) in caseSteps"
            :key="step.title"
            :to="`${casePath}#step-${i + 1}`"
            class="workflow-row"
          >
            <span class="workflow-number">0{{ i + 1 }}</span>
            <div>
              <h3>{{ step.title }}</h3>
              <p>{{ step.action }}</p>
            </div>
            <p class="workflow-result">{{ step.result }}</p>
            <span aria-hidden="true">↗</span>
          </RouterLink>
        </div>

        <div class="channel-grid">
          <article v-for="channel in channels" :key="channel.title">
            <span>{{ channel.number }} / 发现入口</span>
            <h3>{{ channel.title }}</h3>
            <p>{{ channel.body }}</p>
          </article>
        </div>

        <p class="small-note">
          使用<strong>官方通道</strong>时，联网搜索、Google 地图与邮箱补全已内置打通，零配置即可使用；仅 <strong>BYOK 自配模式</strong>需自行准备对应账号与网络条件。
          <RouterLink to="/docs/places-api-key">查看自配说明 →</RouterLink>
        </p>
      </div>
    </section>

    <!-- =====================================================
         Section 5 · 收费与使用方式（BYOK / 官方按量 / 私有化部署）
    ===================================================== -->
    <section id="pricing" class="section section--soft pricing-section">
      <div class="container">
        <div class="section__head section__head--split">
          <div>
            <p class="section__eyebrow">透明灵活的使用方式</p>
            <h2 class="section__title">按量起步不浪费，也支持外贸工厂私有化落地。</h2>
          </div>
          <p class="section__desc">
            告别动辄上万元的传统年费软件，按自己的团队规模与动手偏好自由选择。
          </p>
        </div>

        <div class="pricing-grid">
          <!-- BYOK -->
          <article class="pricing-card">
            <div class="pricing-card__head">
              <span class="pricing-tag">模式一 · 自配钥匙</span>
              <h3>BYOK 模式</h3>
              <p class="pricing-price"><strong>软件全免费</strong><span>自行配置外部服务</span></p>
              <p class="pricing-fit">适合有技术配置能力、或手里已有现成 API 账号的用户。</p>
            </div>
            <div class="pricing-card__body">
              <ul class="pricing-list">
                <li>Windows 桌面客户端完全免费开源，零软件使用费</li>
                <li class="is-warn"><strong>有一定技术门槛</strong>：需手动申请并对接大模型、联网搜索、Google 地图、Hunter 4 项服务</li>
                <li class="is-warn"><strong>单独订阅浪费大</strong>：4 项分别包月合计通常 <strong>¥800+ / 月</strong>，单人用不完造成大量浪费</li>
                <li class="is-warn"><strong>免费额度不耐用</strong>：若使用各平台免费额度，通常跑不了几次就会触顶中断</li>
              </ul>
              <RouterLink class="btn btn-secondary pricing-btn" to="/download">
                下载并自行配置
              </RouterLink>
            </div>
          </article>

          <!-- 官方通道（主推） -->
          <article class="pricing-card pricing-card--featured">
            <span class="pricing-ribbon">推荐首选 · 最省心划算</span>
            <div class="pricing-card__head">
              <span class="pricing-tag pricing-tag--accent">模式二 · 开箱即用</span>
              <h3>官方通道模式</h3>
              <p class="pricing-price pricing-price--accent">
                <strong>按量付费</strong><span>用多少花多少 · 不浪费</span>
              </p>
              <p class="pricing-fit">适合绝大多数外贸业务员、SOHO 与中小外贸团队。</p>
            </div>
            <div class="pricing-card__body">
              <ul class="pricing-list pricing-list--star">
                <li><strong>零配置、3 分钟上手</strong>：大模型 + 联网搜索 + Google 地图 + Hunter 邮箱全部内置打通</li>
                <li><strong>纯按量计费，绝不浪费</strong>：省去 4 个平台 ¥800+/月固定订阅费，不跑不花钱</li>
                <li><strong>小额即可实测效果</strong>：告别免费额度动不动限流，先用自家产品跑通满意再加量</li>
                <li><strong>业务数据仍留在本机</strong>：客户端跑在自己电脑，官方通道仅代转接口调用</li>
              </ul>
              <div class="pricing-actions">
                <RouterLink class="btn btn-primary pricing-btn" to="/download">
                  立即下载体验
                </RouterLink>
                <button
                  type="button"
                  class="text-link pricing-sublink"
                  @click="openWechatModal('微信扫码 · 领官方通道体验额度', '扫码加微信，领取新用户体验额度并获取快速上手协助')"
                >
                  加微信领体验额度 →
                </button>
              </div>
            </div>
          </article>

          <!-- 私有化部署 -->
          <article class="pricing-card pricing-card--enterprise">
            <div class="pricing-card__head">
              <span class="pricing-tag pricing-tag--dark">模式三 · 企业级方案</span>
              <h3>私有化部署</h3>
              <p class="pricing-price pricing-price--dark">
                <strong>商务对接</strong><span>按企业规模定制</span>
              </p>
              <p class="pricing-fit">适用于外贸工厂、工贸一体与中大型外贸企业。</p>
            </div>
            <div class="pricing-card__body">
              <ul class="pricing-list">
                <li><strong>企业级数据完全隔离可控</strong>：部署至企业自有服务器或内网环境，底价、客户库与邮件记录 100% 归公司，彻底防泄密防飞单</li>
                <li><strong>多业务员团队统一管控</strong>：支持分账号、配额管理与公司标准产品画像共享，新人快速复制销冠打法</li>
                <li><strong>可对接企业现有系统 &amp; 定制</strong>：按需打通企业邮箱 / CRM / ERP，或定制行业专属找客与背调流程</li>
                <li><strong>专属交付与全员实操培训</strong>：1 对 1 协助部署上线、全员培训与长期技术响应</li>
              </ul>
              <button
                type="button"
                class="btn btn-enterprise pricing-btn"
                @click="openWechatModal('企业私有化部署 · 商务对接', '扫码添加微信，沟通外贸工厂/团队私有化部署方案与报价')"
              >
                微信沟通私有化方案
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- =====================================================
         Section 6 · 常见问题（已同步 v0.6.6 最新口径）
    ===================================================== -->
    <section id="faq" class="section section--inverse">
      <div class="container faq-grid">
        <div>
          <p class="section__eyebrow">开始之前</p>
          <h2 class="section__title">你可能还想知道。</h2>
          <RouterLink class="text-link" to="/docs/faq">查看完整使用说明 →</RouterLink>
        </div>
        <div class="faq-list">
          <details
            v-for="(faq, i) in startFaqs"
            :key="faq.question"
            class="faq-item"
            :open="i === 0"
          >
            <summary>{{ faq.question }}<span aria-hidden="true">+</span></summary>
            <p>{{ faq.answer }}</p>
          </details>
        </div>
      </div>
    </section>

    <!-- =====================================================
         Section 7 · 底部转化区（下载 + 微信二维码直扫）
    ===================================================== -->
    <section class="section cta-slab">
      <div class="container cta-slab__grid">
        <div class="cta-slab__copy">
          <p class="section__eyebrow">从你自己的产品开始</p>
          <h2 class="section__title">先跑通一次，再决定怎样扩大。</h2>
          <p class="section__desc">
            准备一个产品官网或说明书，聚焦一个目标市场，10 分钟看到第一批分级海外买家与开发信草稿。遇到安装问题或需要外贸团队私有化方案，欢迎直接微信扫码沟通。
          </p>
          <div class="cta-slab__btns">
            <RouterLink class="btn btn-primary" to="/download">下载 Windows 版</RouterLink>
            <RouterLink class="btn btn-secondary" to="/docs/getting-started">查看快速开始</RouterLink>
          </div>
        </div>

        <div class="cta-qr-box">
          <img
            :src="withBase(siteConfig.wechatQr)"
            alt="FTCS 开发者微信二维码"
            class="cta-qr-img"
            width="888"
            height="1131"
            loading="lazy"
            @click="openZoom(withBase(siteConfig.wechatQr), '微信扫码：领体验额度 / 安装答疑 / 企业私有化咨询')"
          />
          <div class="cta-qr-meta">
            <strong>微信扫码 · 联系开发者</strong>
            <p>领官方通道体验额度 · 1 对 1 实机演示 · 企业私有化咨询</p>
            <span v-if="siteConfig.phone">手机 / 微信：{{ siteConfig.phone }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 截图点击放大 Lightbox -->
    <div
      v-if="zoomModal"
      class="site-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="放大查看图片"
      @click.self="closeZoom"
    >
      <button type="button" class="site-lightbox__close" aria-label="关闭大图" @click="closeZoom">×</button>
      <figure class="site-lightbox__fig">
        <img :src="zoomModal.src" :alt="zoomModal.caption" />
        <figcaption>{{ zoomModal.caption }}</figcaption>
      </figure>
    </div>
  </div>
</template>
