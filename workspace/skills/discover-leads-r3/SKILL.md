---
name: discover-leads-r3
description: 执行 R3 地图发现：Google Places 按城市/品类找本地商户，补官网后打开公司站，判断是不是目标客户并了解公开信息，再写入 raw/R3.jsonl。用户说开始 R3、地图发现、discover-leads-r3 时使用。
phase: 1
inputs:
  - name: product_id
    type: string
    required: true
  - name: max_queries
    type: number
    required: false
outputs:
  - path: data/leads/{product_id}/raw/R3.jsonl
    schema: RawLead
  - path: data/exploration/{product_id}/runs/{run_id}.json
    schema: ExplorationRun
---

# discover-leads-r3

**R3 地图发现**：用 expansion 里的地图发现词，经 **Google Places API** 找本地商户 → 解析或补全 **公司官网** → **chrome 打开官网**，判断是不是目标客户并了解这家公司的公开信息 → 在本探索会话里把六段画像与破冰和公司字段一次写入 `raw/R3.jsonl`。判为目标客户后直接调用保存工具。收到「线索已存在」则继续下一家。只在原始线索里的同域仍可直接覆盖画像。

```text
R3 词 → Places Search（pageSize=任务指令 places_result_limit）→ 过滤 → Details（不超过 floor(实际返回×0.75)）→ 官网? → [无则 Tavily 补搜] → chrome 官网（判断并了解）→ 直接 lead_append_raw 或 lead_set_company_intelligence；「线索已存在」则继续下一家
```

发现层 **只用 Places**；补官网用 Tavily `search_web`（不带 `include_domains`）。**不**打开 Google 地图页面。

## 何时使用

- 画像 `ready`，且 `expansion.json` 含合格 **R3 词**（`round=R3`，无 `site_id`）
- 用户说「开始 R3」「地图发现」「discover-leads-r3」
- `GOOGLE_PLACES_API_KEY` 已配置（`places-api` MCP）；探索页「开始 R3」须 Preflight 通过

## 任务调用

通过产品列表确认 `scope.product_id`。可在 parameters 指定 max_queries，使用桌面返回的本轮渠道和数量限制。

必填不明确时用 `question` 补齐，用户取消就结束。参数齐全后在当前会话调用 `lead-store.task_begin`，task_type 为 `discover-leads-r3`。收到 running 后按 `prepared.instructions` 和下面的步骤执行；收尾调用 `lead-store.task_done`，传回本次 task_id 和实际结果。调用格式见工作区 AGENTS.md。

## 前置条件

- MCP：`lead-store`、`places-api`、`search-api`、`chrome-devtools`
- `data/products/{product_id}/profile.json` — `status == "ready"`
- `data/keywords/{product_id}/expansion.json` — 至少 1 条合格 R3 词

## 输入参数

| 参数 | 默认 | 说明 |
|------|------|------|
| `product_id` | 必填 | 产品 ID |
| `max_queries` | 全部合格 R3 词 | 按 priority 截断；验收可用 1～2 |

`exploration_start` 传 `rounds: ["R3"]`。

## 本轮 Places 数量

| 常量 | 值 | 说明 |
|------|-----|------|
| `places_result_limit` | 任务指令中的值 | `places_text_search` 的 pageSize，表示要多少条。超过 20 条由 places-api 合并后一次返回，调用方不翻页、不使用 `nextPageToken` |
| 每词 Place Details | `floor(本词 Search 实际返回条数 × 0.75)` | 先按下方规则过滤，再按原顺序取到该上限。过滤后不够就有多少查多少 |

## 硬禁令

- **禁止**用 `search_web` + 地图 `include_domains` 作发现（发现只用 Places）。
- **禁止**用内置浏览器或任何页面工具打开 Google 地图（`google.com/maps`、`maps.google.com`、`goo.gl/maps` 等）。
- **禁止**在未打开官网并判断为「是」时 `lead_append_raw`。
- **禁止**未经 chrome 验证就把 Places `websiteUri` 写入 `company.website`。
- **禁止**把整段 Places JSON、店名、地址或 `place_id` 写入 Lead。snippet 固定为「发现：Places 候选，经官网核实」。
- **禁止** query 含 `site:` / `intitle:` / `inurl:` / `filetype:`。

## `regionCode` 推断（可选）

传给 `places_text_search.regionCode`（ISO 3166-1 alpha-2）。推断不出则 **省略**。

**优先级：**

1. Query 中显式国家/地区词（如 `Germany`/`Deutschland`→`DE`，`Texas` 且美国语境→`US`）
2. 画像 `target_markets.regions` 能明确定位到唯一国家 → 该国代码
3. `language` 辅助（**仅当** profile 国家唯一匹配；**禁止** DE+AT+CH 并存时单凭 `de` 猜）

| 语境 | `regionCode` |
|------|--------------|
| Germany / Deutschland | `DE` |
| United States / USA | `US` |
| United Kingdom / UK | `GB` |
| France | `FR` |
| Canada | `CA` |
| Australia | `AU` |
| Austria / Österreich | `AT` |
| Switzerland / Schweiz | `CH` |
| Netherlands | `NL` |
| Italy / Italia | `IT` |
| Spain / España | `ES` |

## 调用上限

| 上限 | 值 |
|------|-----|
| 每词 Text Search | 1 次调用。`pageSize` 用任务指令中的 `places_result_limit`。超过 20 条由 places-api 合并，不要自己翻页 |
| 每词 Place Details | `floor(本词 places_text_search 实际返回条数 × 0.75)`。先过滤，再按原顺序取到该上限 |
| 每词 Tavily 补官网 | `floor(本词 places_text_search 实际返回条数 × 0.75)`。已有官网的不补搜、不占次数。分母是 Search 返回的地点条数，不是 Details 条数 |
| 补官网 `num_results` | 任务指令中的 `search_num_results` |

先按 `max_queries` 截词，再套上表。已解析出的公司官网都打开并判断。判为目标客户后直接调用保存工具；只在原始线索里的同域仍可直接 `lead_set_company_intelligence`。不设每词、每轮的官网打开次数上限。

Tavily `DAILY_LIMIT_EXCEEDED` 或官方通道 402 → 立即停止并 `exploration_finish`。

Places `MISSING_PLACES_API_KEY` / 401 / 403 → **停止整任务**，提示设置 → 探索 → Places Key。

## POI / types 过滤

**黑名单**（`types` 任一命中且 **无** 白名单 type → 丢弃，不调 Details）：

`gas_station`, `parking`, `parking_garage`, `transit_station`, `bus_station`, `train_station`, `subway_station`, `light_rail_station`, `airport`, `heliport`, `atm`, `bank`, `church`, `mosque`, `synagogue`, `hindu_temple`, `hospital`, `doctor`, `dentist`, `pharmacy`, `school`, `primary_school`, `secondary_school`, `university`, `cemetery`, `funeral_home`, `police`, `fire_station`, `local_government_office`, `city_hall`, `courthouse`, `embassy`, `zoo`, `amusement_park`, `casino`, `stadium`

**白名单（辅助，非充分）**：`store`, `home_goods_store`, `hardware_store`, `furniture_store`, `flooring_store`, `general_contractor`, `electrician`, `plumber`, `moving_company`, `supplier`, `wholesaler`, `restaurant`, `shopping_mall`

另丢弃：空 `displayName`、纯泛称（如仅 "Parking"）、`businessStatus === "CLOSED_PERMANENTLY"`、地址与画像目标国家明显冲突、本 run 已处理过的 `placeId`。

过滤后按 Search **原顺序**取前 `floor(本词实际返回条数 × 0.75)` 条调 Details。不够就有多少查多少。

## 不得当作官网的域名

校验 Places `websiteUri` 与 Tavily 结果时，host 去 `www.` 后：

**地图（硬禁）：** `google.com`（path 含 `/maps`）、`maps.google.com`、`goo.gl`（maps）、`business.google.com`

**社媒 / 平台：** `linkedin.com`, `facebook.com`, `fb.com`, `instagram.com`, `x.com`, `twitter.com`, `tiktok.com`, `youtube.com`, `wikipedia.org`, `reddit.com`, `quora.com`, `pinterest.com`, `amazon.`, `ebay.`

**目录 / 聚合：** `kompass.com`, `europages.`, `yellowpages.`, `yelp.com`, `crunchbase.com`, `dnb.com`, `bbb.org`

## Tavily 补官网消歧

无有效 `websiteUri` 时，用商户 `displayName`（可加画像国家/品类）做 `search_web`，**不传** `include_domains`。

从结果里选官网 URL，须同时满足：

1. 标题含公司核心词（与 `displayName` 一致或明显同一主体）
2. host 不属于上文「不得当作官网的域名」
3. 不像目录/黄页/新闻（Kompass、Europages、Yellow Pages、Crunchbase 列表、明显 `/news/` 文章）
4. 像公司自有站点（品牌域、首页或 about）

四条里任一条拿不准 → **跳过**该 candidate。

## 打开官网后

打开官网要做两件事，不要只为了打一个「是/否」：

1. **判断**是不是目标客户。对照 `profile.json` 和你实际打开的页面。
2. **了解**这家公司：公司名、业务、国家或区域、在卖什么或服务谁，以及页面上公开的邮箱、电话。这些会写进线索和画像；页面上没有的不要编。

先看打开的这一页。已经够判断，并且公司事实和公开联系方式也在这页上，就不要再点。不够就在**同一域名**里继续打开能补上缺口的页面（关于、产品或服务、联系我们，或页脚里的这些链接）。够写判断和画像就停。不要把整站点完，不要打开站外、地图或社媒。

**写入 Lead（是）**，若满足 **大部分**：

- 公司类型符合 `buyer_personas.company_types`（distributor / importer / retailer / contractor 等）
- 国家/业务区域符合 `target_markets.regions`（若可判断）
- 网站业务与 `products` 相关（经销、使用、项目采购、进口）
- 不是纯资讯、招聘、政府站、明显竞品出口商官网

**跳过（否）**，若：

- 纯媒体/目录/个人博客
- 与产品完全无关
- 明显是同品类 **出口商/竞品**（非你的目标客户）
- 无法识别为公司网站
- 页面打不开、登录墙到空白、内容与 `displayName` 对不上

## 执行步骤

### Step 0：准备

1. `lead-store.product_get` — 画像 ready
2. `lead-store.keywords_get` — 读取计划词。返回 `next_offset` 时用其值作为 `offset` 继续，直到为空。
3. `search-api.search_usage` — 自定义通道查日配额；官方通道以余额为准
4. 若计划词数为 0：**不要** `exploration_start`，提示先 `expand-keywords`
5. `lead-store.exploration_start({ product_id, rounds: ["R3"] })` — 记住 `run_id`

计数：`search_calls`（Tavily 补官网）、`crawl_pages`（官网打开）、`leads_found`；汇报可加 `places_search_calls`、`places_details_calls`。

### Step 1：查看本次计划

桌面已按渠道、站点可用性、优先级和任务上限排好顺序。按 `search_queries` 顺序执行，向用户说明本次计划总数 `total`。结合 `market`、`buyer_type` 和 `intent` 理解搜索方向，最终以企业公开业务证据判断是否符合画像。

主搜用原句、原语言和 `query_id: search_query.id`。为某家企业补搜或查询详情时沿用该编号并标记 `purpose: "supplement"`。每个词处理结束后提交 `query_progress`，有候选因出错或中断未核实时用 `partial` 并简述原因，正常完成用 `complete`。中途记录单个错误不提前结束整条词。

### Step 2：逐词 — Places 发现（不写 Lead）

#### 2a. Text Search

```
places-api.places_text_search({
  query_id: search_query.id, purpose: "primary",
  textQuery: search_query.query,
  languageCode: search_query.language,
  regionCode: <§regionCode 推断，可选>,
  pageSize: <任务指令 places_result_limit>
})
```

- 成功：`places_search_calls` +1
- `MISSING_PLACES_API_KEY` / 401 / 403 → 停止整任务，`exploration_finish`，提示配 Key
- `PLACES_GATEWAY_NOT_READY` → 停止，提示网关未就绪或改 BYOK
- 其他错误 → 该词记 error，下一词
- **禁止** chrome

#### 2b. 本地过滤

对 `places[]` 应用 [POI / types 过滤](#poi--types-过滤) → `candidates[]`。

#### 2c. Place Details

按过滤后的原顺序调用，次数不超过 `floor(本词 places_text_search 实际返回条数 × 0.75)`。过滤后不足该上限时，有多少查多少：

```
places-api.place_details({
  query_id: search_query.id, purpose: "supplement",
  placeId: candidate.placeId,
  languageCode: search_query.language
})
```

- 成功：`places_details_calls` +1；失败跳过；同一 `placeId` 不重复调
- **禁止** `lead_append_raw`、**禁止** chrome

### Step 3：解析官网（仍不写 Lead）

对每个 Details 成功的 candidate：

**有 `websiteUri`：** 规范化 URL，host 不在黑名单 → `website_url`，进 Step 4。

**无或无效：** 若本词 Tavily 补搜次数还没达到 `floor(本词 places_text_search 实际返回条数 × 0.75)`：

```
search-api.search_web({
  query_id: search_query.id, purpose: "supplement",
  query: "{displayName} official website {country_or_region?} {product_or_category?}",
  language: search_query.language,
  num_results: <任务指令 search_num_results>
})
```

按 [Tavily 补官网消歧](#tavily-补官网消歧) 选 URL；`search_calls` +1。失败 → 下一 candidate。

### Step 4：打开官网

有 `website_url` 时：

1. 直接打开官网，按 [打开官网后](#打开官网后) 判断并了解这家公司。不要先调用 `leads_get_scored`，也不要先对照线索库再决定是否保存。只在原始线索里的同域仍可在判断为「是」之后直接 `lead_set_company_intelligence`。

```
在内置浏览器中 chrome-devtools: new_page(url) 或 navigate_page → website_url
take_snapshot（必要时 evaluate_script）
```

这一页不够就继续打开本站其他页，每页再 `take_snapshot`。每打开一个本站页面，`crawl_pages` +1。否或打不开 → 不写 Lead，也不调用 `lead_set_company_intelligence`。内置浏览器不可用 → 告诉用户：内置浏览器未就绪，请重新检测或重启应用。

### Step 5：写入（仅判断为「是」）

在本探索会话里先写好六段和破冰（材料只用本轮 Places/搜索摘要、已打开的官网和 `product_get`；没有公开信息的段写「暂无公开信息」）。不要另开会话，不要把 Markdown 另存成画像。判为目标客户后直接调用 `lead_append_raw` 或 `lead_set_company_intelligence`。不要先 `leads_get_scored`。收到 `skipped: true`（「线索已存在」）继续下一家，不把探索标 failed，`leads_found` 不加。只在原始线索里的同域仍可直接覆盖。画像校验失败与跳过要分开：校验失败只重试这一家，不把整次运行标成 failed。

```
lead-store.lead_append_raw({
  product_id,
  round: "R3",
  lead: {
    query_id: search_query.id,
    run_id,
    company: {
      name: "<官网页面上的公司名；页面没有清晰名称时写短说明或留空>",
      website: "<打开过的官网 URL>",
      country: "...",
      description: "..."
    },
    source: {
      url: "<与 company.website 相同>",
      type: "tavily_search",
      snippet: "发现：Places 候选，经官网核实"
    },
    match_reason: "经 Places 发现后，打开官网核实：<官网业务证据，禁止空泛，不要贴 formattedAddress>",
    contacts: [{ type: "email", value: "sales@...", confidence: "medium" }],
    raw_score: 70,
    companyIntelligence: {
      businessModel: "商业模式与体量",
      productsBrands: "主营产品与品牌",
      targetMarket: "目标市场与客户",
      supplyChain: "供应链与采购倾向",
      industryPosition: "行业地位与优势",
      collabOpportunity: "合作机会与跟进建议",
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
  lead_id: "<已有原始线索 id>",
  businessModel: "...",
  productsBrands: "...",
  targetMarket: "...",
  supplyChain: "...",
  industryPosition: "...",
  collabOpportunity: "...",
  icebreak: "..."
})
```

- `run_id` 与 Step 0 一致
- `source.snippet` **必须**是 `发现：Places 候选，经官网核实`
- `company.name` 来自官网页面，不用 Places `displayName` 填这个字段
- `company.website` / `source.url` 为 **chrome 打开过的官网**，不是地图链
- `source.type` 固定 `tavily_search`
- `companyIntelligence` 只含上面七个字符串，不要传 `status` 或 Markdown 字段
- 邮箱和电话仍只放在 `contacts`，不要写进 `companyIntelligence`。页面上没有就 `[]`
- 新公司 `lead_append_raw` 成功时 `leads_found` +1；`skipped: true`（「线索已存在」）不加；只在原始线索上的覆盖也不加

### Step 6：每词进度

```
lead-store.exploration_update({
  query_progress: { query_id: search_query.id, state: "complete" },
  product_id,
  run_id,
  queries_executed: <累计>,
  leads_found: <累计>,
  search_calls: <累计 Tavily>,
  crawl_pages: <累计>,
  error: "<可选>"
})
```

`crawl_pages` 不计 Places、不计地图页。

### Step 7：完成与汇报

```
lead-store.exploration_finish({ product_id, run_id, status: "completed" })
```

0 条 Lead 也可 `completed`。

汇报：`run_id`、路径、`raw/R3.jsonl`；R3 词数、Places Search/Details 次数、Tavily/官网打开次数、写入数；跳过原因；1～3 条样例或「无新线索」；下一步 `score-and-dedupe`。

## 错误处理

| 情况 | 处理 |
|------|------|
| 无 expansion 或无合格 R3 词 | 提示先 `expand-keywords` |
| `MISSING_PLACES_API_KEY` | 停止。当前没有可用的 Places Key。请打开设置 → 探索，申请官方 Places Key 或填写自备 Key。 |
| Places 401/403 或配额（官方 Key） | 停止，不重试，不改用自备 Key。若提示「已欠费，请充值」就用这句；否则原样说明 Google 返回的错误。 |
| Places 401/403（自备 Key） | 停止，并说明 Key 无效或未启用 Places API (New)。不查官方状态。 |
| `PLACES_GATEWAY_NOT_READY` | 停止。Places 不经服务器代调。请使用直连（PLACES_PROVIDER=custom），并配置官方下发 Key 或自备 Key。 |
| 单词 Search 5xx/超时 | 该词 error，继续 |
| Details / Tavily / 官网失败 | 跳过 candidate |
| 内置浏览器不可用 | 停止。告诉用户：内置浏览器未就绪，请重新检测或重启应用 |

## 数据约定

### RawLead — `data/leads/{product_id}/raw/R3.jsonl`

| 字段 | 说明 |
|------|------|
| `round` | `R3` |
| `company.website` / `source.url` | 已打开并判断过的官网 |
| `company.name` | 官网页面上的公司名，不用 Places 店名 |
| `source.snippet` | `发现：Places 候选，经官网核实` |
| `source.type` | `tavily_search` |
| `match_reason` | 经 Places 发现后，打开官网核实，加上官网业务证据 |
| `query_id` / `run_id` | 搜索词与本次运行 |
| `contacts` | 可选。官网上的邮箱和电话，形如 `{ type, value, confidence }`；没有则 `[]` |

### 探索运行 — `data/exploration/{product_id}/runs/{run_id}.json`

`rounds`: `["R3"]`。

### places-api

- Search：`textQuery` = expansion `query` 原样；`pageSize` 用任务指令中的 `places_result_limit`。一次调用即可，不要传 `pageToken`
- Details：过滤后按原顺序取到 `floor(实际返回条数 × 0.75)`；FieldMask 由 MCP 冻结
- 响应在 `content[0].text`；`error: true` 时读 `code` / `message`

## 示例对话

> 请对 prod_20260712_001 按 skill `discover-leads-r3` 执行，最多 1 个 R3 词。

## 流水线

- **上一步**：`expand-keywords`（含可用的 R3 地图发现词）
- **下一步**：`score-and-dedupe`
