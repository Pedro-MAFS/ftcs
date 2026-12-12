---
name: extract-product-profile
description: 根据资料库中的网站、Office、PDF、普通文本或图片生成或更新产品画像，计算就绪度并保存。仅查阅文档时使用 read-document。
phase: -1
inputs:
  - name: website_url
    type: string
    required: false
  - name: file_paths
    type: array
    required: false
  - name: product_id
    type: string
    required: false
outputs:
  - path: data/products/{product_id}/profile.json
    schema: ProductProfile
---

# extract-product-profile

从用户提交的产品信息中提取结构化**产品画像**，并保存至 `data/products/{product_id}/profile.json`。

## 何时使用

- 用户提供**公司网站 URL**，需要提取公司与产品信息
- 用户需要根据 Office、PDF 或普通文本类产品资料建立画像
- 用户提供**产品图片**（jpg/png/webp 等），需要从画面提取产品信息
- 用户说「建立产品画像」「分析我的产品」「提取产品信息」

## 任务调用

新建画像时，确认用户选择的资料库来源。需要选择时从 `data/library/files/` 列出原始资料，包括普通文本、DOCX、XLSX、PPTX、PDF、图片和网站书签，展开目录并用真实相对路径供用户多选。旧版 Office 不列为可选资料。用户指定了旧文件时，提示先另存为对应新版格式。若没有其他可用资料，暂不启动任务。将选中的路径放入 `parameters.library_sources`，`scope.product_id` 为 null。桌面分配产品 ID、复制资料原件，使用返回的 `product_id`、`website_urls` 和 `input_files`。

修改已有画像时，确认真实产品 ID 和用户想修改的内容。用该 ID 填写 `scope.product_id`，`parameters` 传空对象。开始后先调用 `product_get` 读取当前画像，再按用户要求修改并用同一个产品 ID 调用 `product_save`。保留未要求修改的字段，修改数组中的某项时提交合并后的完整数组。此分支不需要选择资料库来源。

必填不明确时用 `question` 补齐，用户取消就结束。参数齐全后在当前会话调用 `lead-store.task_begin`，task_type 为 `extract-product-profile`。收到 running 后按 `prepared.instructions` 和下面的步骤执行；收尾调用 `lead-store.task_done`，传回本次 task_id 和实际结果。调用格式见工作区 AGENTS.md。

## 前置条件

- 工作区内存在 `config/scoring-rules.yaml`（就绪度阈值等）
- MCP `lead-store` 已配置
- 有网站时，内置浏览器已就绪。打开页面仍用 chrome-devtools 的 `new_page` 或 `navigate_page`，然后 `take_snapshot`

## 输入分流策略


| 输入类型 | 使用工具                       | 行为    |
| ---- | -------------------------- | ------------- |
| 公司网站 | `chrome-devtools-mcp`      | 打开首页，按需自由探索站内页面 |
| 普通文本 | 智能体原生 Read 工具              | 直接读取文本内容      |
| DOCX、XLSX、PPTX、PDF | `document-reader` | 按需读取产品快照，核对关键字段及位置 |
| 图片 | 智能体原生 Read（**多模态**）     | 识别画面中的产品名、规格、卖点等，合并进画像 |
| 旧版 Office | `lead-store.file_classify` | 跳过 `.doc`、`.xls`、`.ppt`，请用户分别另存为 `.docx`、`.xlsx`、`.pptx` 后重新选择 |


桌面端已过滤不支持的格式。摘要中说明 `prepared.skipped` 里的文件和原因，其他可用资料继续处理。

## 执行步骤

### Step 0：初始化

使用 task_begin 返回的产品 ID 及该产品的 inputs 清单。

### Step 1：判断输入类型

- 有 `website_url` → 走 **网站分支**（Step 2A）
- 有 `input_files` → 对每个文件调用 `lead-store.file_classify`（可选；桌面端已过滤）
  - `supported` → 走 **文本文件分支**（Step 2B）
  - **`image`** → **Read 多模态**读取图片，提取产品信息（Step 2C）
  - `pdf` / `office` → 走 **文档分支**（Step 2D）
  - `special` / `unknown` → 跳过该文件，向用户说明原因。旧版 Office 按工具提示请用户另存为新版格式。
- 两者都有 → 分别执行后 **合并进同一份画像**
- **仅图片、无官网无文本**：允许执行；Read 全部图片后组装画像；若全部 Read 失败 → 提示用户补充 txt 或官网
- `source_inputs`：
  - 每个官网 URL 一条 `{ "type": "website", "url": "...", "crawled_at": "..." }`
  - 每个已读文本一条 `{ "type": "file", "path": "data/products/{id}/inputs/…", "uploaded_at": "..." }`
  - **不要**把 `inputs/` 里的网站书签 markdown（frontmatter `type: website`）写成 `type: file`

### Step 2A：网站分支（chrome-devtools-mcp）

1. `navigate_page` 或 `new_page` 打开 `website_url`
2. `take_snapshot` 获取首页内容，提取：
  - 公司名、简介、国家/地区
  - 导航结构与站内链接线索
3. `evaluate_script` 收集站内链接，供后续探索参考：
  ```javascript
   () => Array.from(document.querySelectorAll('a[href]'))
     .map(a => ({ text: a.innerText.trim(), href: a.href }))
     .filter(x => x.href.startsWith(location.origin))
  ```
4. **按需自由探索**（不设页面数量上限）：
  - 由智能体根据当前已收集信息与画像缺口，自行决定下一步访问哪些页面
  - 优先访问与画像字段相关的页面，例如：
    - 产品列表 / 产品详情 / 产品分类页
    - About / Company / Factory
    - Contact / 认证 / 资质页
    - 应用案例、解决方案、新闻稿（若有助于推断买家场景）
  - 若网站产品结构较深（多级分类、系列产品页），可继续向下探索，直到产品信息足够完整
  - 每访问一页：`navigate_page` + `take_snapshot`（必要时 `evaluate_script`）提取：
    - 产品名称、规格、材质、应用场景
    - 认证（ISO、CE、UL 等）
    - 联系方式、差异化卖点
  - **停止探索的条件**（满足其一即可）：
    - 已能构建完整画像，预计 `readiness.score >= 60`
    - 继续访问新页面不再带来有价值的画像字段
    - 网站结构已穷尽，或剩余链接与画像无关
5. 合并所有已访问页面信息，整理为画像字段；在 `source_inputs` 中可记录主要访问过的 URL

### Step 2B：文件分支（智能体原生工具）

1. 对每个 `supported` 文件：
  - 使用 Read 工具读取文件内容
  - 使用桌面端返回的原件路径，不重复复制
2. 从文件内容提取：
  - 公司信息、产品列表、规格、MOQ、目标市场等
3. 在 `source_inputs` 中记录：
  ```json
   { "type": "file", "path": "data/products/{id}/inputs/xxx.txt", "uploaded_at": "..." }
  ```

### Step 2C：图片分支（Read 多模态）

1. 对每个 `image` 文件（或 Prompt 列表中的 `.jpg`/`.png`/`.webp` 等路径）：
  - 使用 Read 工具 **多模态**读取（不要当纯文本打开）
  - 从画面提取：产品名称、规格、材质、卖点、包装、认证标识等可见信息
2. 某张图片 Read 失败 → **跳过该张**，继续处理其它文件；在最终汇报中说明
3. 在 `source_inputs` 中记录（path 为 inputs 下 **原图** 路径）：
  ```json
   { "type": "file", "path": "data/products/{id}/inputs/…/样品图.jpg", "uploaded_at": "..." }
  ```

### Step 2D：Office 与 PDF 原件

参考 `read-document`，按需调用 `document-reader`。新建时只读 `prepared.input_files` 中的原件。修改时从 `product_get` 的 `source_inputs` 定位该产品的原件。不要遍历目录寻找替代文本，不用资料库同名文件替换快照。

扫描页、图表和图片按需用 `document_render` 查看或识别。核对产品规格、单位、数量阶梯、适用型号和认证范围。注明 OCR 来源，存疑的数字不得写成确定参数。在 `source_inputs` 记录 `type: file`、原件 `path` 和 `note`，写明实际采用的字段和位置（如「厚度采用画册第 12 页」）。区分已读未采用、部分可读和读取失败。某份不可用就报告原因并继续其余资料。

### Step 3：构建画像对象

组装 `ProductProfile`（路径：`data/products/{product_id}/profile.json`）。必填/推荐字段如下。

**顶层**

| 字段 | 必填 | 说明 |
|------|------|------|
| `id` | 是 | 与目录名一致，格式 `prod_{YYYYMMDD}_{seq}` |
| `status` | 是 | 由就绪度决定：`draft` / `ready` |
| `company` | 是 | 卖方公司 |
| `products` | 是 | 至少一个产品 |
| `buyer_personas` | 推荐 | 目标买家 |
| `target_markets` | 推荐 | 缺省则全球搜索 |
| `competitors` | 可选 | 竞品，便于后续关键词 |
| `source_inputs` | 是 | 记录本次输入来源 |

**示例结构**

```json
{
  "id": "prod_20260712_001",
  "version": 1,
  "created_at": "ISO8601",
  "updated_at": "ISO8601",
  "status": "draft",
  "company": {
    "name": "...",
    "website": "https://...",
    "country": "CN",
    "description": "...",
    "certifications": ["ISO9001", "CE"]
  },
  "products": [
    {
      "name": "...",
      "name_en": "...",
      "category": "...",
      "materials": [],
      "specs": [],
      "moq": "",
      "use_cases": [],
      "differentiators": []
    }
  ],
  "buyer_personas": [
    {
      "role": "procurement_manager",
      "company_types": ["distributor", "importer", "OEM"],
      "regions": ["EU", "NA"],
      "pain_points": []
    }
  ],
  "target_markets": {
    "regions": ["EU", "NA"],
    "excluded_regions": [],
    "languages": ["en"]
  },
  "competitors": [{ "name": "...", "website": "https://..." }],
  "source_inputs": []
}
```

网站输入时 `source_inputs` 记录：

```json
{ "type": "website", "url": "...", "crawled_at": "ISO8601" }
```

官网 + 文本同时存在时，两类都要有，例如：

```json
[
  { "type": "website", "url": "https://example.com", "crawled_at": "ISO8601" },
  { "type": "file", "path": "data/products/prod_…/inputs/绿森/说明.md", "uploaded_at": "ISO8601" }
]
```

**就绪度（由 lead-store 计算，勿手改）**

- `company.name` + `company.website`：+20
- ≥1 个 `products[].name`：+20
- `products[].use_cases`：+15
- `buyer_personas`：+20
- `target_markets.regions`：+15
- `competitors`：+10
- `score < 60` → `status = draft`，需追问补全后再探索

### Step 4：保存与就绪度检查

1. 本次需要从资料提取但全部来源不可用时，保留已有画像，调用 `task_done` 报 failed，说明需重新提供的资料。取得有效内容后再调用 `lead-store.product_save` 保存画像
2. 检查返回的 `readiness` 和 `status`：
  - `status == "ready"` → 告知用户画像已就绪，可进入关键词扩展
  - `status == "draft"` → 根据 `follow_up_questions` 向用户追问缺失信息
3. 若需等待用户补充信息，先结束本次任务。用户补充后，以相同 `product_id` 调用新的 `task_begin`，再更新画像。

### Step 5：输出摘要

向用户展示：

- 产品 ID 与保存路径
- 主要采用的资料与出处、未读范围和失败原因。有部分成果但未完成时用 partial 结束任务
- 公司与核心产品摘要
- 就绪度分数与状态
- 缺失字段（如有）
- 下一步建议（`expand-keywords` 或继续补全画像）

## 输出要求

- 保存成功时写入 `data/products/{product_id}/profile.json`
- `id` 与目录名一致
- `readiness` 由 `lead-store` 自动计算，不要手动覆盖
- 禁止编造无法从输入中推断的事实；不确定的字段留空

## 错误处理


| 情况                  | 处理                                        |
| ------------------- | ----------------------------------------- |
| 网站无法访问              | 告知用户检查 URL，建议改提供文本资料                      |
| 内置浏览器不可用 | 停止打开网站。告诉用户：内置浏览器未就绪，请重新检测或重启应用。已有文本或图片则继续生成 |
| 特殊文件                | 跳过该文件，有官网或文本则继续生成；不要整次停止           |
| 画像分数 < 60           | 保存为 `draft`，追问后继续                         |


## 示例对话

**网站输入**：

> 请从这个网站提取产品画像：[https://example-valves.com](https://example-valves.com)

**文件输入**：

> 请根据这个产品说明文件建立画像：D:\docs\product-intro.md

**官网 + 文本**：

> 这个产品夹里有公司网站，也有说明书，请合并生成一份画像。

## 流水线

- 本 Skill 完成后 → `expand-keywords`
- 工作区根目录为含 `config/scoring-rules.yaml` 与 `data/` 的目录（即 `workspace/`）

