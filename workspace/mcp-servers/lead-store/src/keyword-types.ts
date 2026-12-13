import { z } from "zod";

export const KeywordDimensionSchema = z.enum([
  "product",
  "scenario",
  "buyer",
  "geo",
  "competitor",
]);

export type KeywordDimension = z.infer<typeof KeywordDimensionSchema>;

// Keep the persisted schema readable for historical rounds and older R2 rows.
export const SearchQuerySchema = z.object({
  id: z.string(),
  query: z.string(),
  dimension: KeywordDimensionSchema,
  language: z.string().default(""),
  market: z.string().optional(),
  buyer_type: z.string().optional(),
  intent: z.string().optional(),
  origin: z.enum(["ai", "manual_added", "manual_edited", "legacy"]).optional(),
  previous_query_id: z.string().optional(),
  priority: z.enum(["high", "medium", "low"]),
  round: z.enum(["R1", "R2", "R3", "R4"]),
  site_id: z.string().min(1).optional(),
});

export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const KeywordExpansionSchema = z.object({
  product_id: z.string(),
  generated_at: z.string(),
  version_id: z.string().optional(),
  parent_version_id: z.string().optional(),
  change_source: z.enum(["expansion", "manual", "legacy"]).optional(),
  save_request_id: z.string().optional(),
  review_queries: z.array(SearchQuerySchema.extend({ reason: z.string() })).optional(),
  dimensions: z.object({
    product: z.array(z.string()),
    scenario: z.array(z.string()),
    buyer: z.array(z.string()),
    geo: z.array(z.string()),
    competitor: z.array(z.string()),
  }),
  search_queries: z.array(SearchQuerySchema),
  stats: z.object({
    total_queries: z.number(),
    by_round: z.record(z.string(), z.number()),
    by_dimension: z.record(z.string(), z.number()).optional(),
  }),
});

export type KeywordExpansion = z.infer<typeof KeywordExpansionSchema>;

// Keep the tool's input a plain object so clients see site_id and the three supported rounds.
const SearchQueryInputSchema = SearchQuerySchema.omit({ id: true, origin: true, previous_query_id: true }).extend({
  market: z.string().trim().max(120).optional().describe("目标市场，可跨国。无地域限制可省略"),
  buyer_type: z.string().trim().max(160).optional().describe("企业类型，例如木材经销商"),
  intent: z.string().trim().max(500).optional().describe("说明与产品有关的采购或使用场景"),
  round: z.enum(["R1", "R2", "R3"]),
  query: z.string().trim().min(1).describe("自然语言检索句，不含 site: / intitle: / inurl: / filetype:"),
  language: z.string().trim().min(1).describe("查询中主要业务词的语言代码，如 de、fr、en，不按目标国家推断"),
  site_id: z.string().trim().min(1).optional().describe("仅 R2 必填，使用本次启用的站点 ID"),
});

export const KeywordExpansionInputSchema = KeywordExpansionSchema.pick({ dimensions: true }).extend({
  search_queries: z.array(SearchQueryInputSchema),
  manual_review: z.array(z.object({query_id: z.string(), reason: z.string().trim().min(1).max(300)})).optional()
    .describe("需要暂停的手工词原行编号及原因，其他有效手工词自动保留"),
});

// Older imports and manually edited queries may lack these fields. New model output must explain the buyer.
export const GeneratedExpansionSchema = KeywordExpansionInputSchema.extend({
  search_queries: z.array(SearchQueryInputSchema.extend({
    buyer_type: z.string().trim().min(1).max(160).describe("期望触达的企业类型"),
    intent: z.string().trim().min(1).max(500).describe("与本产品有关的采购或使用场景"),
  })),
});

export type KeywordExpansionInput = z.infer<typeof KeywordExpansionInputSchema>;

export const SearchQueryWriteSchema = SearchQueryInputSchema.superRefine((query, ctx) => {
  if ((query.round === "R2") !== Boolean(query.site_id)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: query.round === "R2" ? "R2 搜索词必须填写 site_id" : "只有 R2 搜索词可以带 site_id",
      path: ["site_id"],
    });
  }
  if (/\b(site|intitle|inurl|filetype)\s*:/i.test(query.query)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `${query.round} 搜索词不能包含 site: / intitle: / inurl: / filetype:`,
      path: ["query"],
    });
  }
});

export const KeywordExpansionWriteSchema = KeywordExpansionInputSchema.extend({
  search_queries: z.array(SearchQueryWriteSchema).min(1),
});

// Count submitted language tags only. A language tag cannot identify the target market.
export function keywordSaveReceipt(saved: KeywordExpansion) {
  const byLanguage = new Map<string, number>();
  const bySite = new Map<string, number>();
  for (const { language, site_id, round } of saved.search_queries) {
    byLanguage.set(language, (byLanguage.get(language) ?? 0) + 1);
    if (round === "R2" && site_id) bySite.set(site_id, (bySite.get(site_id) ?? 0) + 1);
  }
  return {
    success: true,
    product_id: saved.product_id,
    expansion_path: `data/keywords/${saved.product_id}/expansion.json`,
    stats: saved.stats,
    version_id: saved.version_id,
    retained_manual: saved.search_queries.filter(q => q.origin?.startsWith("manual_")).length,
    pending_review: saved.review_queries?.length ?? 0,
    by_language: Object.fromEntries(byLanguage),
    r2_by_site: Object.fromEntries(bySite),
    dimensions_covered: Object.entries(saved.stats.by_dimension ?? {})
      .filter(([, count]) => count > 0)
      .map(([dimension]) => dimension),
  };
}
