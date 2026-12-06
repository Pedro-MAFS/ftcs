import { withBase } from '../lib/base'

export const casePath = '/cases/product-to-outreach'
export const caseVideoId = 'BV1Zbxc6aEu7'
export const caseVideoUrl = `https://www.bilibili.com/video/${caseVideoId}/`
export const caseAsset = (name: string) => withBase(`cases/product-to-outreach/${name}`)
export const caseSteps = [
  { time: 6, label: '00:06', title: '先让 AI 读懂你的产品', action: '输入官网，检查产品画像，并补充目标市场。', result: '产品、卖点、目标买家与市场方向。', check: '产品描述和买家类型，是否符合你的实际业务？', image: '01-product-profile.jpg' },
  { time: 30, label: '00:30', title: '把产品名展开成搜索方向', action: '新建探索任务，再点击「编辑关键词」检查和调整。', result: '本次生成 160 条搜索词，覆盖全网、社媒和地图。', check: '结合品类、买家角色和地区，确认你想找的渠道。', image: '02-keywords.jpg' },
  { time: 50, label: '00:50', title: '从不同入口发现候选企业', action: '选择发现渠道，点击开始，再到「线索」查看结果。', result: '公司官网、地区与业务信息汇入同一线索库。', check: '搜索结果仍需核验，不代表对方已有采购需求。', image: '03-web-discovery.jpg' },
  { time: 78, label: '01:18', title: '判断哪些企业值得跟进', action: '点击「评分去重」，打开公司详情检查匹配理由。', result: '累计 89 条记录去重保留 86 条，其中 A 级 10 条。', check: '结合公司画像与实际经营范围，决定优先联系谁。', image: '05-company-detail.jpg' },
  { time: 98, label: '01:38', title: '为选定企业准备第一封信', action: '在企业所在行点击「写邮件」，检查后通过并保存。', result: '英文开发信草稿、中文对照与个性化依据。', check: '确认引用和供货承诺准确，再自行安排发送与跟进。', image: '06-email-review.jpg' },
]

export const startFaqs = [
  {
    question: '第一次使用，需要准备什么？',
    answer:
      '一台 Windows 10 / 11（64位）电脑，以及你的产品官网或说明书资料。安装后按首次引导一键准备运行环境，选择官方通道（零配置按量）或 BYOK 免费自配即可开始。',
  },
  {
    question: '使用费用怎么算？',
    answer:
      '提供三种方式：1）BYOK 模式软件全免费，需自行配置大模型、联网搜索、Google 地图与 Hunter（单独订阅通常合计 ¥800+/月，且免费额度不耐用）；2）官方通道模式零配置、按量付费，用多少花多少，推荐大多数外贸业务员与小团队首选；3）外贸工厂与中大型企业可商务对接私有化部署。',
  },
  {
    question: '客户资料和邮件数据会传到第三方云端吗？',
    answer:
      '工作区资料、产品画像、线索库和邮件记录全部保存在你自己的本机电脑上，不会进入公共名录库与同行共享。企业级客户还可通过私有化部署实现完全内网隔离与多账号权限管控。',
  },
  {
    question: '会直接替我群发开发信吗？能直接收发邮件吗？',
    answer:
      '绝不盲目群发垃圾邮件。每封开发信都先结合目标公司背景生成可改草稿，由你审核确认后再发出。连接工作区邮箱（企业邮箱或 Gmail）后，可直接点「通过并发送」，并在工作区里像微信聊天一样按联系人跟进往来邮件。',
  },
  {
    question: 'A 级线索就是一定有采购意向的客户吗？',
    answer:
      'A 级代表系统结合你的产品画像与对方企业官网信息给出的高匹配分级，用于帮你排定优先核验与跟进顺序，不代表对方已经发出采购意向。',
  },
]
