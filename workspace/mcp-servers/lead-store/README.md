# lead-store MCP Server

外贸获客系统的数据存储 MCP 服务，Phase 1 基于 JSON 文件。

## 功能

| Tool | 说明 |
|------|------|
| `product_save` | 保存或更新产品画像，自动计算就绪度和状态，记录来源时间 |
| `product_get` | 按 ID 读取画像 |
| `product_list` | 列出所有画像 |
| `product_generate_id` | 生成新产品 ID |
| `profile_compute_readiness` | 预览就绪度（不保存） |
| `file_classify` | 判断输入文件是否支持 |
| `inputs_ensure_dir` | 创建 `inputs/` 归档目录 |
| `keywords_get` | 读取关键词扩展结果 |
| `keywords_save` | 保存大模型生成的关键词扩展（校验 schema，要求画像 ready） |
| `lead_generate_id` | 生成线索 ID |
| `lead_append_raw` | 追加原始线索至 `raw/{round}.jsonl`（应带 `run_id`） |
| `lead_list_raw` | 列出原始线索（可按 `round` / `run_id` 筛选） |
| `exploration_start` | 创建探索运行记录 |
| `exploration_update` | 更新探索进度与 API 用量 |
| `exploration_finish` | 完成探索运行 |
| `exploration_get` / `exploration_list` | 读取探索记录 |
| `leads_score_and_dedupe` | 原始线索去重、评分；写入 scored.json 与 discarded.json |
| `leads_get_scored` | 读取评分后的线索 |
| `email_draft_generate` | 为高意向线索生成邮件草稿（json + md） |
| `email_draft_get` | 读取单条邮件草稿 |
| `email_draft_save` | 保存/更新邮件草稿（智能体润色后） |
| `email_draft_save_zh` | 仅写入中文对照 `subject_zh`/`body_zh`（不改外文） |
| `email_draft_list` | 列出邮件草稿 |
| `site_refresh` | 请求刷新当前工作区的独立站标签页，无需参数。返回 `value.requested: true` 表示已发出刷新请求。标签页未打开时，下次进入会读取最新状态 |
| `site_status` | 查询桌面端管理的站点预览、构建状态和依赖状态 |
| `site_preview` / `site_open_preview` | 启动预览服务 / 在内置浏览器打开已确认的预览 |
| `site_stop_preview` | 停止预览服务；停止可能异步完成，可通过 `site_status` 查询，不会关闭浏览器标签 |
| `site_build` | 发起站点构建检查；通过 `site_status` 查询实际结果 |
| `site_publish` | 用户明确要求时，使用已确认的仓库和分支构建并推送；部署状态以独立站页面为准 |
| `site_domains_list` | 查询当前 Pages 项目的域名列表、状态和默认域名 |
| `site_domain_check` | 查询 `domain_name` 指定域名的 Cloudflare 状态 |
| `site_domain_add` | 用户要求时添加 `domain_name`（完整域名）和 `domain_kind`（`root` 或 `subdomain`）；不会更改 DNS |
| `site_domain_delete` | 用户要求时移除 `domain_name` 的 Pages 关联，不删除 DNS 记录 |

站点工具不需要模型传入工作区路径；域名工具接收上述域名参数，`_ticket` 由桌面运行时注入，不应由模型填写。工具校验当前自由聊天会话、工作区和站点状态，不以 Skill 加载状态作为条件；运行中的业务任务不可使用。刷新可在项目尚未就绪时调用，以便页面识别新项目或展示修复后的状态。调用结果为 `ok` 和 `value`，失败时为 `ok: false`、`code` 和 `message`。预览、构建是异步操作，返回启动状态不代表已完成；发布工具完成后才表示推送结果已确认，Cloudflare 的上线状态仍需另行查看。首次发布须先在页面选择目标。

## 开发

```bash
cd mcp-servers/lead-store
npm install
npm run build
npm test
```

## Cursor 配置

已在项目根 `.cursor/mcp.json` 中配置：

```json
{
  "mcpServers": {
    "lead-store": {
      "command": "node",
      "args": ["mcp-servers/lead-store/dist/mcp.js"]
    }
  }
}
```

修改代码后执行 `npm run build` 并重启 MCP。

## 数据路径

- 画像：`data/products/{product_id}/profile.json`
- 关键词：`data/keywords/{product_id}/expansion.json`
- 原始线索：`data/leads/{product_id}/raw/{round}.jsonl`
- 评分线索：`data/leads/{product_id}/scored.json`
- 邮件草稿：`data/emails/{lead_id}/draft.json`、`draft.md`
- 探索记录：`data/exploration/{product_id}/runs/{run_id}.json`
- 输入归档：`data/products/{product_id}/inputs/`
- 就绪度阈值：`config/scoring-rules.yaml` → `profile_readiness_threshold`

### 关键词保存

`keywords_save` 在 `expand-keywords` 任务中合并手工词并生成新版本。产品画像须已就绪，并且至少有一个产品。

- 外层传 `product_id` 和 `expansion`。后者包含 `dimensions` 和本次新生成的 `search_queries`，合并后必须非空。可选 `manual_review` 为需要暂停的手工词数组，每项包含 `query_id` 和 `reason`。
- `dimensions` 包含 `product`、`scenario`、`buyer`、`geo`、`competitor` 五个短语数组，缺少依据时填空数组。
- 每条查询填写 `query`、`dimension`、`language`、`priority`、`round`、`buyer_type`、`intent`，市场明确时填 `market`。允许 R1、R2、R3。仅 R2 必须填写 `site_id`，保存时按工作区配置和用户偏好校验启用状态。各渠道均使用自然语言，拒绝空白查询、空白语言和 `site:`、`intitle:`、`inurl:`、`filetype:` 运算符。
- 工具先保留有效手工词，再合并生成词，从 `q_001` 开始编号，生成 `generated_at` 和 `stats`。成功回执包含 `expansion_path`、`stats`、`dimensions_covered`、按语言标记计数的 `by_language` 和按社媒站点计数的 `r2_by_site`。后两项仅随回执返回，未出现的键按 0 计。语言计数来自实际保存的查询标记，不能据此推断市场覆盖。校验失败时原文件保持不变。
- `keywords_get` 默认读取当前词表，支持旧 R4 和无站点 R2。扩展中传 `view="manual"` 可看基准版本手工词。探索中按任务固定版本和计划返回搜索词。分页结果用 `next_offset` 作为下一次 `offset`。
- `expansion.json` 为当前版本，`history/{version_id}.json` 为不可变快照。回执含 `version_id`、`retained_manual` 和 `pending_review`。手工编辑和智能体保存执行同一套版本检查。

### 逐词探索记录

`exploration_start` 自动绑定本轮计划和词表版本。`lead_append_raw` 在 `lead` 内传 `run_id`、`query_id`，`lead_set_company_intelligence` 在外层附 `query_id`。每词处理完成时在 `exploration_update` 中传 `query_progress: {query_id, state, reason?}`，`state` 可选 `complete` 和 `partial`。主搜、辅助调用和公司命中由桌面按真实工具回执记录到 `data/exploration/{product_id}/query-events/{run_id}.jsonl`。

### 画像保存

`product_save` 使用 `task_begin` 分配或确认的 `product_id`。只提交需要修改的业务字段。修改来源列表时传完整数组，省略列表则保留原有记录。旧客户端传入的状态、就绪度、版本和时间字段会被忽略。

- 保存时根据合并后的画像和工作区阈值判定 `draft` 或 `ready`。`profile_compute_readiness` 对传入的画像使用相同阈值。已归档和已删除的画像保持原状态。
- 新网站来源的 `crawled_at` 使用本机时间，记录该 URL 首次写入画像的保存时间。同一批次的 URL 共享时间戳。仅从书签清单补入的 URL 没有抓取时间。
- 官网来源按规范化后的网址去重。首页有无末尾斜杠视为同一来源，保留已有时间和备注。子路径、查询参数和片段不同的页面分别记录。
- 文件来源的 `uploaded_at` 优先取 `inputs/_sources.json` 中对应文件的导入批次时间，缺失时取保存时间。再次提交相同 URL 或文件路径会保留已有的有效时间。

## 工作区每日建议

桌面专用建议会话用 `task_begin` 启动 `generate-daily-suggestions`，传空的 `scope` 和 `parameters`。取得 `task_id` 后调用 `daily_suggestions_save({ task_id, outcome, items, note? })`。每项包含 `action, title, basis, target, evidence`。有事项使用 `has_items`，无待办或资料不足分别使用 `nothing_due`、`insufficient_data` 和空数组。工具通过宿主会话票据请求桌面核实引用和写入当天清单。成功返回 `{ ok, date, item_count, already_saved }`；同一活动任务重复保存保留首次结果。桌面根据任务指定 `prepared.mode`。在 `append` 模式中先读取 `prepared.list_path`，只提交新增建议，回执的 `added_count` 是新增条数，`item_count` 是当日总条数。新工作区可用 `upload_product_materials` 指向 `library`，已有资料后用 `generate_product_profile` 并引用相对于 `data/library/files/` 的 `library_source.path`。SEO 改站建议使用 `optimize_site_seo` 和目标 `website_seo(binding_id, page_url)`，证据 `search_performance(binding_id, snapshot_id, row_id)` 须属于本轮准备的快照及目标页面。Google 同步失败时仍可保存其他业务建议。其余流程动作与目标见每日建议 Skill。收到回执后调用 `task_done(succeeded)`。读取错误时直接使用 `task_done(failed)`。

邮箱气泡或写信框发起的后台会话使用 `translate-mail-message`，由桌面绑定账号和对应的邮件或草稿版本。将 `task_begin` 返回的 `prepared.sections` 译为 `prepared.target_language` 指定的语言，调用 `mail_translation_save({ task_id, blocks: [{ id, text }] })`。成功回执包含 `attempt_id` 和 `state: "ready"`；按块编号修正校验错误后可再次提交。译文保存后调用 `task_done`。草稿翻译由主进程校验尝试标识、草稿版本后写回编辑框，不会触发发信。
