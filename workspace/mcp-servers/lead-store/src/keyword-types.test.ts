import test from "node:test";
import assert from "node:assert/strict";
import {
  KeywordExpansionInputSchema,
  KeywordExpansionSchema,
  KeywordExpansionWriteSchema,
  SearchQueryWriteSchema,
} from "./keyword-types.js";

const r2Query = {
  id: "q_001",
  query: "WPC decking distributor Germany",
  dimension: "buyer" as const,
  language: "en",
  priority: "high" as const,
  round: "R2" as const,
};

function expansionWithQueries(
  search_queries: Array<Record<string, unknown>>,
) {
  return {
    product_id: "prod_test",
    generated_at: "2026-08-23T00:00:00.000Z",
    dimensions: {
      product: ["WPC"],
      scenario: [],
      buyer: ["distributor"],
      geo: [],
      competitor: [],
    },
    search_queries,
    stats: { total_queries: search_queries.length, by_round: { R2: search_queries.length } },
  };
}

test("SearchQueryWriteSchema requires site_id on R2", () => {
  const result = SearchQueryWriteSchema.safeParse(r2Query);
  assert.equal(result.success, false);
});

test("SearchQueryWriteSchema accepts R2 with site_id", () => {
  const result = SearchQueryWriteSchema.safeParse({
    ...r2Query,
    site_id: "linkedin_company",
  });
  assert.equal(result.success, true);
});

test("SearchQueryWriteSchema rejects site: in R2 query", () => {
  const result = SearchQueryWriteSchema.safeParse({
    ...r2Query,
    query: "site:linkedin.com WPC decking",
    site_id: "linkedin_company",
  });
  assert.equal(result.success, false);
});

test("SearchQueryWriteSchema rejects site_id on R1", () => {
  const result = SearchQueryWriteSchema.safeParse({
    ...r2Query,
    round: "R1",
    site_id: "linkedin_company",
  });
  assert.equal(result.success, false);
});

const r3Query = {
  id: "q_041",
  query: "Bodenbelag Fachhandel München",
  dimension: "geo" as const,
  language: "de",
  priority: "high" as const,
  round: "R3" as const,
};

test("SearchQueryWriteSchema accepts R3 without site_id", () => {
  const result = SearchQueryWriteSchema.safeParse(r3Query);
  assert.equal(result.success, true);
});

test("SearchQueryWriteSchema rejects site: in R3 query", () => {
  const result = SearchQueryWriteSchema.safeParse({
    ...r3Query,
    query: "site:maps.google.com flooring Munich",
  });
  assert.equal(result.success, false);
});

test("SearchQueryWriteSchema rejects site_id on R3", () => {
  const result = SearchQueryWriteSchema.safeParse({
    ...r3Query,
    site_id: "linkedin_company",
  });
  assert.equal(result.success, false);
});

test("KeywordExpansionWriteSchema rejects R2 without site_id", () => {
  const result = KeywordExpansionWriteSchema.safeParse(
    expansionWithQueries([r2Query]),
  );
  assert.equal(result.success, false);
});

test("KeywordExpansionWriteSchema keeps R2 site_id", () => {
  const parsed = KeywordExpansionWriteSchema.parse(
    expansionWithQueries([{ ...r2Query, site_id: "linkedin_company" }]),
  );
  assert.equal(parsed.search_queries[0].site_id, "linkedin_company");
});

test("keywords_save input exposes business fields only, and accepts a single relevant dimension", () => {
  const input = KeywordExpansionInputSchema.parse(expansionWithQueries([{ ...r2Query, site_id: "linkedin_company" }]));
  assert.deepEqual(Object.keys(input).sort(), ["dimensions", "search_queries"]);
  assert.equal("id" in input.search_queries[0], false);
  assert.equal(KeywordExpansionWriteSchema.parse(input).search_queries.length, 1);
});

test("empty queries, blank language and search operators are rejected even for R1", () => {
  for (const query of ["  ", "site:example.org", "InTitle :dealer", "dealer INURL:retail", "filetype:pdf"]) {
    assert.equal(SearchQueryWriteSchema.safeParse({ ...r2Query, round: "R1", query }).success, false);
  }
  assert.equal(SearchQueryWriteSchema.safeParse({ ...r2Query, round: "R1", language: " " }).success, false);
  assert.equal(KeywordExpansionWriteSchema.safeParse(expansionWithQueries([])).success, false);
});

test("historical R4 and R2 without site_id remain readable but cannot be generated", () => {
  for (const round of ["R4", "R2"]) {
    const legacy = expansionWithQueries([{ ...r2Query, round }]);
    assert.equal(KeywordExpansionSchema.safeParse(legacy).success, true);
    assert.equal(KeywordExpansionWriteSchema.safeParse(legacy).success, false);
  }
});
