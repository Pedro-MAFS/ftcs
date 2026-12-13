---
name: discover-leads
description: 执行 R1 获客探索：Tavily 搜索候选 URL，chrome-devtools 打开页面，判断是不是目标客户并了解公司公开信息，再写入原始线索。用户说开始探索、发现线索、R1 广撒网时使用。
phase: 1
inputs:
  - name: product_id
    type: string
    required: true
  - name: rounds
    type: array
    required: false
  - name: max_queries
    type: number
    required: false
outputs:
  - path: data/leads/{product_id}/raw/{round}.jsonl
    schema: RawLead
  - path: data/exploration/{product_id}/runs/{run_id}.json
    schema: ExplorationRun
---

# discover-leads

基于关键词扩展结果执行**获客探索**：Tavily 搜索 → 打开候选页面，判断是否目标客户并了解这家公司的公开信息 → 在同一次写入里带上六段画像与破冰。画像在**本探索会话**内完成，不要另开会话。

Phase 1 默认执行 **R1 广撒网**。

## 何时使用

- 产品画像与关键词扩展已完成
- 用户说「开始探索」「执行 R1」「发现潜在客户」
- `expand-keywords` 完成后的下一步

## 任务调用

通过产品列表确认 `scope.product_id`。可在 parameters 指定 max_queries，使用桌面返回的本轮渠道和数量限制。

必填不明确时用 `question` 补齐，用户取消就结束。参数齐全后在当前会话调用 `lead-store.task_begin`，task_type 为 `discover-leads`。收到 running 后按 `prepared.instructions` 和下面的步骤执行；收尾调用 `lead-store.task_done`，传回本次 task_id 和实际结果。调用格式见工作区 AGENTS.md。

## 前置条件

- MCP `lead-store`、`search-api`（Tavily）已配置
- 内置浏览器已就绪，并用 chrome-devtools 打开候选页
- `data/products/{product_id}/profile.json` 存在且 `status == "ready"`
- `data/keywords/{product_id}/expansion.json` 已生成

## 输入参数

| 参数 | 默认 | 说明 |
|------|------|------|
| `product_id` | 必填 | 产品 ID |
| `rounds` | `["R1"]` | 探索轮次 |
| `max_queries` | 全部可用词 | 最多执行的搜索词数；桌面端默认传当前 R1 全量，可在探索页限制 |

## 执行步骤

### Step 0：准备

1. `lead-store.product_get` — 确认画像 ready
2. `lead-store.keywords_get` — 读取计划词。返回 `next_offset` 时用其值作为 `offset` 继续，直到为空。
3. `search-api.search_usage` — 确认当日配额未用尽
4. `lead-store.exploration_start` — 创建探索运行记录
   - 记录返回的 `run_id`

### Step 1：查看本次计划

桌面已按渠道、站点可用性、优先级和任务上限排好顺序。按 `search_queries` 顺序执行，向用户说明本次计划总数 `total`。结合 `market`、`buyer_type` 和 `intent` 理解搜索方向，最终以企业公开业务证据判断是否符合画像。

主搜用原句、原语言和 `query_id: search_query.id`。为某家企业补搜或查询详情时沿用该编号并标记 `purpose: "supplement"`。每个词处理结束后提交 `query_progress`，有候选因出错或中断未核实时用 `partial` 并简述原因，正常完成用 `complete`。中途记录单个错误不提前结束整条词。

### Step 2：逐词探索（核心循环）

对每个 `search_query` 执行：

#### 2a. 搜索

原样使用每条查询的 `query` 和 `language`，保留当地行业用语及地名，不统一翻译或改成英语。

```
search-api.search_web({
  query_id: search_query.id, purpose: "primary",
  query: search_query.query,
  language: search_query.language,
  num_results: <任务指令 search_num_results>
})
```

- 若返回 `DAILY_LIMIT_EXCEEDED` → 停止探索，保存进度，告知用户
- 记录 `search_calls` +1

#### 2b. 打开并分析候选 URL

对每条搜索结果（最多 `search_num_results` 个；返回更少则按实际条数）：

1. **跳过**以下站点（非目标客户来源）：
   - 新闻/博客/论坛/百科/社交媒体/纯聚合搜索页
   - 与产品无关的 B2B 平台 listing 页（无具体公司信息）

   同域名不要在打开前跳过。判为目标客户后直接调用 `lead_append_raw` 或 `lead_set_company_intelligence`。不要先调用 `leads_get_scored`，也不要先对照线索库再决定是否保存。

2. 使用 **chrome-devtools-mcp** 打开候选页。这一趟要做两件事，不要只为了打一个「是/否」：

   - **判断**是不是目标客户
   - **了解**这家公司：公司名、业务、国家或区域、在卖什么或服务谁，以及页面上公开的邮箱、电话。这些会写进线索和画像；页面上没有的不要编

   ```
   new_page(url) 或 navigate_page
   → take_snapshot（必要时 evaluate_script）
   ```

   先看打开的这一页。已经够判断，并且公司事实和公开联系方式也在这页上，就不要再点。不够就在**同一域名**里继续打开能补上缺口的页面（关于、产品或服务、联系我们，或页脚里的这些链接），每页再 `take_snapshot`。够写判断和画像就停。不要把整站点完，不要打开站外、新闻列表、招聘或社媒。每打开一个本站页面，`crawl_pages` +1。

3. **智能体判断**是否目标客户：

   **是**，若满足大部分条件：
   - 公司类型符合 `buyer_personas.company_types`（distributor / importer / retailer / contractor 等）
   - 国家/业务区域符合 `target_markets.regions`（若可判断）
   - 网站业务与 `products` 相关（经销、使用、项目采购、进口）
   - 不是纯资讯、招聘、政府、明显竞品官网

   **否**，若：
   - 纯媒体/目录/个人博客
   - 与产品完全无关
   - 明显是中国同类出口商（竞品而非客户）
   - 无法识别为公司网站

4. **若为目标客户** → 在本探索会话里，用本轮已经拿到的搜索摘要、官网公开页和 `product_get` 写好六段与破冰，再调用工具。某一段没有公开信息就写「暂无公开信息」。不要把 Markdown 正文另存成画像，不要为画像再开一轮搜索。不是目标客户：两个工具都不调用。

   - 新域名，或解析不出域名：直接调用 `lead_append_raw`。`companyIntelligence` 只含下面七个字符串，不要传 `status`。校验失败则该次工具失败，不要改成先只写公司。
   - 只在原始线索、尚未进入线索库的同域，且本次仍是目标客户：可以直接调用 `lead_set_company_intelligence`，`lead_id` 用已有那条。
   - 工具返回 `skipped: true` 且 `message` 为「线索已存在」：跳过已成功。继续下一家。不要改字段重试，不要 `exploration_finish` 传 `failed`，`leads_found` 不要加 1。
   - 工具 `isError` 且 `code` 为 `INVALID_COMPANY_INTELLIGENCE`：只重试这一家的字段，不要把整次探索标成 failed，也不要因此停止下一家。

```
lead-store.lead_append_raw({
  product_id,
  round: search_query.round,
  lead: {
    query_id: search_query.id,
    run_id,   // 必须写入 Step 0 的 run_id，供按探索任务筛选
    company: {
      name: "...",
      website: "https://...",
      country: "DE",
      description: "..."
    },
    source: {
      url: "https://...",
      type: "tavily_search",
      snippet: "来自搜索结果的摘要"
    },
    match_reason: "德国 WPC 地板经销商，网站展示 outdoor decking 产品线，与目标市场匹配",
    contacts: [{ type: "email", value: "sales@...", confidence: "medium" }],
    raw_score: 70,
    companyIntelligence: {
      businessModel: "商业模式与体量",
      productsBrands: "主营产品与品牌",
      targetMarket: "目标市场与客户",
      supplyChain: "供应链与采购倾向",
      industryPosition: "行业地位与优势",
      collabOpportunity: "合作机会与跟进建议（只对照本次已读的 product_get）",
      icebreak: "破冰话术"
    }
  }
})
```

只在原始线索、尚未进入线索库的同域，且本次仍是目标客户时，可以直接覆盖：

```
lead-store.lead_set_company_intelligence({
  query_id: search_query.id,
  product_id,
  lead_id,   // 已有原始线索的那条
  businessModel: "...",
  productsBrands: "...",
  targetMarket: "...",
  supplyChain: "...",
  industryPosition: "...",
  collabOpportunity: "...",
  icebreak: "..."
})
```

若返回 `skipped: true` 且 `message` 为「线索已存在」，继续下一家，不要把探索标成 failed。不要先调用 `leads_get_scored`。

`run_id` **必须**与本次 `exploration_start` 返回值一致。  
`match_reason` **必须具体**，说明为何判断为目标客户（引用网站上的产品/业务证据）。  
邮箱和电话仍只放在 `contacts`，不要写进 `companyIntelligence`。

#### 2c. 更新进度

每完成一个 search_query：

```
lead-store.exploration_update({
  query_progress: { query_id: search_query.id, state: "complete" },
  product_id,
  run_id,
  queries_executed: <累计>,
  leads_found: <累计>,
  search_calls: <累计>,
  crawl_pages: <累计>
})
```

### Step 3：完成探索

```
lead-store.exploration_finish({
  product_id,
  run_id,
  status: "completed"
})
```

### Step 4：输出摘要

向用户展示：

- 探索 run_id 与保存路径
- 执行搜索词数 / 找到线索数 / 唯一域名数
- API 用量（search_calls / crawl_pages）
- 3–5 条代表性线索（公司名 + match_reason）
- 下一步建议：`score-and-dedupe`

## 验收标准（Phase 1.3）

- 一轮 R1 探索 ≥ 10 个搜索词
- 产出 ≥ 20 条原始线索
- 每条线索均有 `source.url` 和 `match_reason`

## 错误处理

| 情况 | 处理 |
|------|------|
| 无 expansion.json | 提示先运行 `expand-keywords` |
| TAVILY_API_KEY 未配置 | 提示配置 `.env` 并重启 MCP |
| 搜索配额用尽 | 停止探索，保存进度，建议次日继续 |
| 网站无法打开 | 记录到 `exploration_update.error`，跳过 |
| 内置浏览器不可用 | 停止。告诉用户：内置浏览器未就绪，请重新检测或重启应用 |

## 数据约定（本 Skill 自洽）

### 原始线索 RawLead

写入路径：`data/leads/{product_id}/raw/{round}.jsonl`（每行一条 JSON）

必填字段：

| 字段 | 说明 |
|------|------|
| `company.name` / `company.website` | 公司名与官网 |
| `source.url` | 发现来源页 |
| `source.type` | 如 `tavily_search` |
| `match_reason` | 具体判断依据（禁止空泛） |
| `query_id` / `round` | 来自搜索词 |
| `run_id` | 本次探索运行 ID（新写入必填；历史可为空） |
| `companyIntelligence` | 新写入必填。恰好七个字符串：`businessModel`、`productsBrands`、`targetMarket`、`supplyChain`、`industryPosition`、`collabOpportunity`、`icebreak`。由工具写成 `status=ready`。不要自拟 Markdown 字段 |

可选：`company.country`、`company.description`、`contacts[]`、`raw_score`（0–100 初判）。

### 探索运行 ExplorationRun

由 `exploration_start` / `update` / `finish` 维护，路径：

`data/exploration/{product_id}/runs/{run_id}.json`

关注字段：`status`、`queries_executed`、`leads_found`、`api_usage.search_calls`、`api_usage.crawl_pages`、`errors`。

### search-api 要点

- 工具：`search_web`、`search_usage`
- `search_web` 常用参数：`query`、`language`、`num_results`（用任务指令中的 `search_num_results`）
- 日配额耗尽时返回 `DAILY_LIMIT_EXCEEDED` → 停止并保存进度
- Key 来自工作区 `.env` 的 `TAVILY_API_KEY`（由 MCP 环境注入）

## 示例对话

> 请对 prod_20260712_001 执行 R1 探索，最多 10 个搜索词。

> 基于已有关键词，开始发现 WPC 塑木产品的潜在客户。

## 流水线

- 上一步：`expand-keywords`
- 下一步：`score-and-dedupe`
