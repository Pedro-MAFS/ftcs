import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { keywordSaveReceipt } from "./keyword-types.js";
import { ProductProfileInputSchema } from "./profile-types.js";
import { evaluateProfile, saveProfile, profileForReader, loadProfile, listProfiles, saveKeywords, loadKeywords } from "./storage.js";

function createTempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "ftcs-test-"));
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(
    join(dir, "config", "scoring-rules.yaml"),
    "profile_readiness_threshold: 60\n",
    "utf8"
  );
  mkdirSync(join(dir, "data", "products"), { recursive: true });
  return dir;
}

test("saveProfile creates and updates product profile", () => {
  const root = createTempProject();

  try {
    const first = saveProfile(
      root,
      {
        company: { name: "ACME Valves", website: "https://acme.test" },
        products: [{ name: "Ball Valve", use_cases: ["water treatment"] }],
        buyer_personas: [{ role: "procurement_manager", company_types: ["distributor"] }],
        target_markets: { regions: ["EU"] },
        source_inputs: [{ type: "file", path: "inputs/intro.txt" }],
      },
      "prod_test_001"
    );

    assert.equal(first.created, true);
    assert.equal(first.profile.status, "ready");
    assert.equal(first.profile.readiness.score, 90);

    const loaded = loadProfile(root, "prod_test_001");
    assert.ok(loaded);
    assert.equal(loaded?.company.name, "ACME Valves");

    const second = saveProfile(
      root,
      {
        competitors: [{ name: "Rival Co" }],
      },
      "prod_test_001"
    );

    assert.equal(second.created, false);
    assert.equal(second.profile.competitors.length, 1);
    assert.equal(second.profile.readiness.score, 100);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("profile status uses the workspace threshold on the first save and on updates", () => {
  const root = createTempProject();
  try {
    const legacy = {
      company: { name: "ACME", website: "https://example.com" },
      products: [{ name: "Valve", use_cases: ["Water"] }],
      buyer_personas: [{ role: "Buyer" }],
      target_markets: { regions: ["EU"] },
      status: "draft", readiness: { score: 0 }, version: 20, updated_at: "2099-01-01",
    };
    const parsed = ProductProfileInputSchema.parse(legacy);
    assert.deepEqual(Object.keys(parsed).sort(), ["buyer_personas", "company", "products", "target_markets"]);
    const { profile } = saveProfile(root, legacy, "p");
    assert.equal(profile.readiness.score, 90);
    assert.equal(profile.status, "ready");
    assert.equal(profile.version, 1);

    writeFileSync(join(root, "config/scoring-rules.yaml"), "profile_readiness_threshold: 95\n", "utf8");
    assert.equal(evaluateProfile(root, parsed).status, "draft");
    const echoed = { ...legacy, status: "ready" };
    assert.equal(saveProfile(root, echoed, "p").profile.status, "draft");
    assert.equal(saveProfile(root, { competitors: [{ name: "Rival" }] }, "p").profile.status, "ready");
    assert.equal(saveProfile(root, { products: [] }, "p").profile.status, "draft");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("profile source timestamps come from the server and survive edits and reordering", () => {
  const root = createTempProject();
  try {
    const folder = join(root, "data/products/p/inputs");
    const file = "data/products/p/inputs/说明.md";
    const imported = "2020-01-01T00:00:00.000Z";
    const future = "2099-01-01T00:00:00.000Z";
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "_sources.json"), JSON.stringify({ created_at: imported, files: [file] }), "utf8");
    const website = { type: "website" as const, url: "https://example.com", crawled_at: future };
    const document = { type: "file" as const, path: file, uploaded_at: future };
    const input = { source_inputs: [website, document], created_at: future, updated_at: future };
    assert.deepEqual(ProductProfileInputSchema.parse(input), { source_inputs: [
      { type: "website", url: website.url }, { type: "file", path: file },
    ] });
    const first = saveProfile(root, input, "p").profile;
    assert.notEqual(first.created_at, future);
    assert.equal(first.source_inputs[0].crawled_at, first.created_at);
    assert.equal(first.source_inputs[1].uploaded_at, imported);
    assert.deepEqual(saveProfile(root, { company: { name: "A" } }, "p").profile.source_inputs, first.source_inputs);

    // Reproduce a previous save with a valid timestamp and an impossible one.
    first.source_inputs[0].crawled_at = imported;
    first.source_inputs.push({ ...website, url: website.url + "/old" });
    writeFileSync(join(folder, "../profile.json"), JSON.stringify(first), "utf8");
    const next = saveProfile(root, { source_inputs: [
      { ...document, path: file.replaceAll("/", "\\") },
      { ...website, note: "Company" }, { ...website, url: website.url + "/new" },
      { ...website, url: website.url + "/old" },
    ] }, "p").profile;
    assert.equal(next.source_inputs[0].uploaded_at, imported);
    assert.equal(next.source_inputs[1].crawled_at, imported);
    assert.equal(next.source_inputs[1].note, "Company");
    assert.equal(next.source_inputs[2].crawled_at, next.updated_at);
    assert.equal(next.source_inputs[3].crawled_at, next.updated_at);
    assert.deepEqual(saveProfile(root, { source_inputs: [] }, "p").profile.source_inputs, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("saving equivalent homepage URLs keeps a single citation and its first timestamp", () => {
  const root = createTempProject();
  try {
    const site = { type: "website" as const, url: "https://www.lvsenwpc.com" };
    const cited = { ...site, url: site.url + "/", note: "首页" };
    const first = saveProfile(root, { source_inputs: [site, cited] }, "p").profile;
    assert.equal(first.source_inputs.length, 1);
    assert.equal(first.source_inputs[0].note, "首页");
    const original = "2020-01-02T00:00:00.000Z";
    first.source_inputs[0].crawled_at = original;
    writeFileSync(join(root, "data/products/p/profile.json"), JSON.stringify(first), "utf8");
    const next = saveProfile(root, { source_inputs: [cited] }, "p").profile;
    assert.deepEqual(next.source_inputs, [{ ...cited, crawled_at: original }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listProfiles reads data/products and skips _example", () => {
  const root = createTempProject();

  try {
    mkdirSync(join(root, "data", "leads"), { recursive: true });
    mkdirSync(join(root, "data", "keywords"), { recursive: true });
    const profile = {
      company: { name: "ACME Valves", website: "https://acme.test" },
      products: [{ name: "Ball Valve", use_cases: ["water treatment"] }],
      buyer_personas: [{ role: "procurement_manager", company_types: ["distributor"] }],
      target_markets: { regions: ["EU"] },
      source_inputs: [{ type: "file" as const, path: "inputs/intro.txt" }],
    };
    saveProfile(root, profile, "prod_list_001");
    saveProfile(root, { ...profile, company: { name: "Example" } }, "_example");

    assert.deepEqual(
      listProfiles(root).map((item) => item.id),
      ["prod_list_001"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listProfiles skips soft-deleted and unreadable profiles", () => {
  const root = createTempProject();
  const profile = {
    company: { name: "ACME Valves", website: "https://acme.test" },
    products: [{ name: "Ball Valve", use_cases: ["water treatment"] }],
    buyer_personas: [{ role: "procurement_manager", company_types: ["distributor"] }],
    target_markets: { regions: ["EU"] },
    source_inputs: [{ type: "file" as const, path: "inputs/intro.txt" }],
  };

  try {
    saveProfile(root, profile, "prod_live_001");
    saveProfile(root, profile, "prod_gone_001");
    const gonePath = join(root, "data", "products", "prod_gone_001", "profile.json");
    const gone = JSON.parse(readFileSync(gonePath, "utf8")) as { status: string };
    gone.status = "deleted";
    writeFileSync(gonePath, `${JSON.stringify(gone, null, 2)}\n`, "utf8");
    mkdirSync(join(root, "data", "products", "prod_bad_001"), { recursive: true });
    writeFileSync(join(root, "data", "products", "prod_bad_001", "profile.json"), "{", "utf8");

    assert.deepEqual(
      listProfiles(root).map((item) => item.id),
      ["prod_live_001"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const keywordDimensions = {
  product: ["WPC decking"], scenario: [], buyer: ["distributor"], geo: [], competitor: [],
};
const buyerQuery = {
  query: "WPC decking distributor Germany",
  dimension: "buyer", language: "en", priority: "high", round: "R1",
} as const;

test("saveKeywords owns IDs, timestamps and counts even when an old caller supplies them", (t) => {
  const root = createTempProject();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = {
    product_id: "other",
    generated_at: "2000-01-01T00:00:00Z",
    dimensions: keywordDimensions,
    stats: { total_queries: 100, by_round: { R1: 100 } },
    search_queries: [
      { ...buyerQuery, id: "duplicate" },
      { ...buyerQuery, id: "duplicate", round: "R2" as const, site_id: "linkedin_company" },
      { ...buyerQuery, round: "R3" as const, query: "  Holzfachhandel München  ", language: "de" },
    ],
  };
  const saved = saveKeywords(root, "p", input);
  assert.equal(saved.product_id, "p");
  assert.notEqual(saved.generated_at, input.generated_at);
  assert.deepEqual(saved.search_queries.map(q => q.id), ["q_001", "q_002", "q_003"]);
  assert.equal(saved.search_queries[1].site_id, "linkedin_company");
  assert.equal(saved.search_queries[2].query, "Holzfachhandel München");
  assert.deepEqual(saved.stats, {
    total_queries: 3, by_round: { R1: 1, R2: 1, R3: 1 }, by_dimension: { buyer: 3 },
  });
  assert.deepEqual(loadKeywords(root, "p"), saved);
});

test("multilingual expansion preserves local queries and reports languages separately from R2 sites", (t) => {
  const root = createTempProject();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const saved = saveKeywords(root, "p", {
    dimensions: keywordDimensions,
    search_queries: [
      { ...buyerQuery, query: "WPC Terrassendielen Großhandel Deutschland", language: "de" },
      { ...buyerQuery, query: "négoce bois terrasse composite France", language: "fr" },
      { ...buyerQuery, query: "timber and decking distribution Germany", round: "R2", site_id: "linkedin_company" },
      { ...buyerQuery, query: "pose de terrasses composites en Gironde", language: "fr", round: "R2", site_id: "facebook_page" },
      { ...buyerQuery, query: "Holzfachhandel München", language: "de", round: "R3" },
      { ...buyerQuery, query: "installateur de terrasses Bordeaux", language: "fr", round: "R3" },
    ],
  });
  const receipt = keywordSaveReceipt(saved);
  assert.deepEqual(receipt.by_language, { de: 2, fr: 3, en: 1 });
  assert.deepEqual(receipt.r2_by_site, { linkedin_company: 1, facebook_page: 1 });
  assert.deepEqual(receipt.stats.by_round, { R1: 2, R2: 2, R3: 2 });
  assert.deepEqual(receipt.dimensions_covered, ["buyer"]);
  const loaded = loadKeywords(root, "p")!;
  assert.deepEqual(loaded, saved);
  assert.equal(loaded.search_queries[1].query, "négoce bois terrasse composite France");
  assert.equal(loaded.search_queries[4].language, "de");
  assert.equal("by_language" in loaded || "by_language" in loaded.stats, false);
});

test("saveKeywords checks the workspace registry and enabled overrides before replacing a file", (t) => {
  const root = createTempProject();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "config/explore-r2-sites.yaml"), `sites:
  - id: custom
    label: Custom
    include_domains:
      - example.org
    default_enabled: false
`, "utf8");
  const save = (site_id?: string) => saveKeywords(root, "p", {
    dimensions: keywordDimensions,
    search_queries: [buyerQuery, { ...buyerQuery, round: "R2", site_id }],
  });
  assert.throws(() => save(), /site_id/);
  assert.throws(() => save("linkedin_company"), /不存在/);
  assert.throws(() => save("custom"), /未启用/);
  assert.equal(loadKeywords(root, "p"), null);
  mkdirSync(join(root, "data/prefs"), { recursive: true });
  const override = (custom: boolean) =>
    writeFileSync(join(root, "data/prefs/explore-r2.json"), JSON.stringify({ enabled: { custom } }), "utf8");
  override(true);
  const saved = save("custom");
  assert.equal(saved.search_queries[1].site_id, "custom");
  override(false);
  assert.throws(() => save("custom"), /未启用/);
  assert.throws(() => saveKeywords(root, "p", { dimensions: keywordDimensions, search_queries: [] }));
  assert.deepEqual(loadKeywords(root, "p"), saved);
  const noSocial = keywordSaveReceipt(saveKeywords(root, "p", {
    dimensions: keywordDimensions, search_queries: [buyerQuery],
  }));
  assert.equal(noSocial.stats.total_queries, 1);
  assert.deepEqual(noSocial.r2_by_site, {});
  assert.deepEqual(noSocial.by_language, { en: 1 });
});

test("product_get uses original selections even for an old profile without rewriting it", () => {
  const root = createTempProject();
  try {
    const original = "data/products/p/inputs/报价.xlsx";
    const old = original + ".txt";
    saveProfile(root, { source_inputs: [{ type: "file", path: old }] }, "p");
    const folder = join(root, "data/products/p/inputs");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "_sources.json"), JSON.stringify({
      product_id: "p", files: [old], source_inputs: [{ type: "file", library_path: "报价.xlsx" }]
    }));
    assert.deepEqual(profileForReader(root, "p")?.source_inputs.map(s => s.path), [original]);
    assert.equal(loadProfile(root, "p")?.source_inputs[0].path, old);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
