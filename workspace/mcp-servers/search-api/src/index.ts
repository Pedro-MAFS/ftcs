#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { tracedSearch } from "../../shared/search-trace.mjs";

const traceParams = {
  _ticket: z.string().optional().describe('Desktop runtime only; omit.'),
  query_id: z.string().optional().describe('词表原编号，如 q_001。补搜和详情用所属主词编号'),
  purpose: z.enum(['primary','supplement']).optional().describe('原词主搜用 primary，补查官网或详情用 supplement'),
};
import { readCache, writeCache } from "./cache.js";
import { GatewaySearchError, searchViaGateway } from "./gateway.js";
import { findProjectRoot } from "./paths.js";
import {
  getSearchProvider,
  getTavilyApiKey,
  mapTavilyResults,
  prepareIncludeDomains,
  SearchResponseSchema,
  searchTavily,
} from "./tavily.js";
import { getDailyUsage, incrementSearchUsage } from "./usage.js";

const server = new McpServer({
  name: "search-api",
  version: "0.4.3",
});

function isGatewayProvider(provider: string): boolean {
  return provider === "gateway" || provider === "ftcs-gateway";
}

server.tool(
  "search_web",
  "Search the web and return structured results (title, url, snippet). Uses cache; official channel bills via token gateway. Optional include_domains is forwarded to Tavily (R2). Without it, R1 sends exclude_domains for social/directory hosts.",
  {
    ...traceParams,
    query: z.string().describe("Search query string"),
    language: z.string().default("en").describe("Language hint for cache key, e.g. en, de"),
    num_results: z.number().int().min(1).max(10).default(5).describe("Max results to return"),
    include_domains: z
      .array(z.string().max(200))
      .max(10)
      .optional()
      .describe("Optional host/path prefixes for Tavily include_domains, e.g. linkedin.com/company"),
  },
  async (input) => tracedSearch("search-api_search_web", input, async () => {
    const { query, language, num_results, include_domains } = input;
    const root = findProjectRoot();
    const provider = getSearchProvider();
    const gateway = isGatewayProvider(provider);

    if (provider !== "tavily" && !gateway) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: true,
              code: "UNSUPPORTED_PROVIDER",
              message: `Supported providers: tavily, gateway. Current: ${provider}`,
            }),
          },
        ],
      };
    }

    try {
      const prepared = prepareIncludeDomains(include_domains);
      const includeDomains = prepared.upstream.length ? prepared.upstream : undefined;

      const cached = readCache(root, query, language, num_results, includeDomains);
      const usage = getDailyUsage(root);

      if (cached) {
        const payload = SearchResponseSchema.parse({
          query,
          language,
          provider: cached.provider,
          cached: true,
          results: cached.results.slice(0, num_results),
          usage: {
            search_calls: usage.search_calls,
            daily_limit: usage.limit,
          },
        });

        return {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        };
      }

      // 官方网关模式：不走本地日限额（以账户余额为准）；缓存未命中才计次/扣费
      if (!gateway) {
        incrementSearchUsage(root);
      }

      const raw = gateway
        ? await searchViaGateway(query, num_results, language, includeDomains)
        : await searchTavily(query, num_results, getTavilyApiKey(), includeDomains);
      const results = mapTavilyResults(raw.results).slice(0, num_results);
      writeCache(root, query, language, num_results, provider, results, includeDomains);

      const updatedUsage = getDailyUsage(root);
      const payload = SearchResponseSchema.parse({
        query,
        language,
        provider,
        cached: false,
        results,
        usage: {
          search_calls: updatedUsage.search_calls,
          daily_limit: updatedUsage.limit,
        },
      });

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    } catch (error) {
      if (error instanceof GatewaySearchError) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: true,
                code: error.code,
                message: error.message,
                http_status: error.httpStatus,
              }),
            },
          ],
        };
      }
      const message = error instanceof Error ? error.message : String(error);
      const code = message.includes("daily limit") ? "DAILY_LIMIT_EXCEEDED" : "SEARCH_FAILED";
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({ error: true, code, message }),
          },
        ],
      };
    }
  })
);

server.tool(
  "search_usage",
  "Get today's search API usage and daily limit (local quota; official channel bills via gateway balance).",
  {},
  async () => {
    const root = findProjectRoot();
    const usage = getDailyUsage(root);
    const provider = getSearchProvider();
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ...usage,
              provider,
              billing: isGatewayProvider(provider) ? "gateway_balance" : "local_daily_limit",
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
