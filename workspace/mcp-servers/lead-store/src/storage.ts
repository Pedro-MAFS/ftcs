import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { dedupeWebsites, mergeSourceInputs, websiteKey, type SourcesManifest } from "./profile-sources.js";
import { dirname, join } from "node:path";
import type { ProductProfile, ProductProfileInput } from "./profile-types.js";
import { ProductProfileSchema, SourceInputWriteSchema } from "./profile-types.js";
import {
  buildFollowUpQuestions,
  computeReadiness,
  parseReadinessThreshold,
  resolveStatus,
} from "./readiness.js";
import { generateProductId } from "./product-id.js";
import {
  findProjectRoot,
  getConfigPath,
  getInputsDir,
  getKeywordsPath,
  getProductsDir,
  getProfilePath,
} from "./paths.js";
import {
  KeywordExpansionWriteSchema,
  KeywordExpansionSchema,
  type KeywordExpansion,
  type KeywordExpansionInput,
} from "./keyword-types.js";
import { listExploreR2Sites } from "./explore-r2-sites.js";

function nowIso(): string {
  return new Date().toISOString();
}

function readThreshold(root: string): number {
  const configPath = getConfigPath(root);
  if (!existsSync(configPath)) {
    return 60;
  }
  const text = readFileSync(configPath, "utf8");
  return parseReadinessThreshold(text);
}

export function loadProfile(root: string, productId: string): ProductProfile | null {
  const profilePath = getProfilePath(root, productId);
  if (!existsSync(profilePath)) {
    return null;
  }
  const raw = JSON.parse(readFileSync(profilePath, "utf8"));
  return ProductProfileSchema.parse(raw);
}

/** The original selections, not a directory scan, determine which inputs can be cited. */
export function profileForReader(root: string, productId: string): ProductProfile | null {
  const profile = loadProfile(root, productId);
  if (!profile) return null;
  const manifestPath = join(getInputsDir(root, productId), "_sources.json");
  if (!existsSync(manifestPath)) return profile;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const source_inputs = mergeSourceInputs(profile.source_inputs, { ...manifest, product_id: productId });
    return ProductProfileSchema.parse({ ...profile, source_inputs });
  } catch {
    // A corrupt manifest must not prevent the user from opening their profile.
    return { ...profile, source_inputs: profile.source_inputs.filter(s => s.type !== "file") };
  }
}

function loadProfileForList(root: string, productId: string): ProductProfile | null {
  try {
    const profile = loadProfile(root, productId);
    if (!profile || profile.status === "deleted") return null;
    return profile;
  } catch {
    return null;
  }
}

export function evaluateProfile(root: string, input: ProductProfileInput) {
  const readiness = computeReadiness({
    company: input.company ?? {},
    products: input.products ?? [],
    buyer_personas: input.buyer_personas ?? [],
    target_markets: input.target_markets ?? {},
    competitors: input.competitors ?? [],
  });
  return { readiness, status: resolveStatus(readiness, readThreshold(root)) };
}

function validTime(value: string | undefined, upperBound: string) {
  return value && Date.parse(value) <= Date.parse(upperBound) ? value : undefined;
}

function fileImportTimes(root: string, productId: string, now: string) {
  const times = new Map<string, string>();
  const manifestPath = join(getInputsDir(root, productId), "_sources.json");
  if (!existsSync(manifestPath)) return times;
  try {
    const manifest: SourcesManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const imported = validTime(manifest.created_at, now);
    if (imported && Array.isArray(manifest.files)) {
      for (const file of manifest.files) {
        if (typeof file === "string") times.set(file.replaceAll("\\", "/"), imported);
      }
    }
  } catch {
    // Older workspaces may lack a readable import manifest. Use save time.
  }
  return times;
}

function sourceKey(source: ProductProfile["source_inputs"][number]) {
  if (source.type === "website") return "website:" + websiteKey(source.url);
  if (source.type === "file") return "file:" + source.path?.replaceAll("\\", "/");
  return source.type + ":" + (source.path ?? source.url ?? source.note);
}

function stampSources(
  root: string,
  productId: string,
  input: ProductProfileInput,
  existing: ProductProfile | null,
  now: string
): ProductProfile["source_inputs"] {
  const previous = dedupeWebsites(existing?.source_inputs ?? []);
  if (!input.source_inputs) return previous;
  const bySource = new Map(previous.map(s => [sourceKey(s), s]));
  const imports = input.source_inputs.some(s => s.type === "file") ? fileImportTimes(root, productId, now) : undefined;
  // A source cannot have been recorded after the profile containing it.
  const lastSave = validTime(existing?.updated_at, now) ?? now;
  return dedupeWebsites(input.source_inputs).map(raw => {
    const source = SourceInputWriteSchema.parse(raw);
    const old = bySource.get(sourceKey(source));
    if (source.type === "website") {
      return { ...source, crawled_at: validTime(old?.crawled_at, lastSave) ?? now };
    }
    if (source.type === "file") {
      const imported = imports?.get(source.path?.replaceAll("\\", "/") ?? "");
      return { ...source, uploaded_at: validTime(old?.uploaded_at, lastSave) ?? imported ?? now };
    }
    return { ...source, created_at: validTime(old?.created_at, lastSave) ?? now };
  });
}

export function saveProfile(
  root: string,
  input: ProductProfileInput,
  productId?: string
): {
  profile: ProductProfile;
  follow_up_questions: string[];
  created: boolean;
} {
  const resolvedId = productId ?? input.id ?? generateProductId(root);
  const existing = loadProfile(root, resolvedId);
  const timestamp = nowIso();

  const merged = {
    id: resolvedId,
    version: existing?.version ?? 1,
    created_at: existing?.created_at ?? timestamp,
    updated_at: timestamp,
    company: {
      ...existing?.company,
      ...input.company,
    },
    products: input.products ?? existing?.products ?? [],
    buyer_personas: input.buyer_personas ?? existing?.buyer_personas ?? [],
    target_markets: {
      ...existing?.target_markets,
      ...input.target_markets,
    },
    competitors: input.competitors ?? existing?.competitors ?? [],
    source_inputs: stampSources(root, resolvedId, input, existing, timestamp),
  };

  const { readiness, status } = evaluateProfile(root, merged);

  const profile: ProductProfile = ProductProfileSchema.parse({
    ...merged,
    status: existing?.status === "archived" || existing?.status === "deleted" ? existing.status : status,
    readiness,
  });

  const profilePath = getProfilePath(root, resolvedId);
  mkdirSync(dirname(profilePath), { recursive: true });
  writeFileSync(profilePath, `${JSON.stringify(profile, null, 2)}\n`, "utf8");

  return {
    profile,
    follow_up_questions: buildFollowUpQuestions(readiness.missing_fields),
    created: !existing,
  };
}

export function listProfiles(root: string): ProductProfile[] {
  const productsDir = getProductsDir(root);

  let entries: string[] = [];
  try {
    entries = readDirNames(productsDir);
  } catch {
    return [];
  }

  return entries
    .filter((name) => name !== "_example")
    .map((name) => loadProfileForList(root, name))
    .filter((profile): profile is ProductProfile => profile !== null)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

function readDirNames(path: string): string[] {
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

export function ensureInputsDir(root: string, productId: string): string {
  const inputsDir = getInputsDir(root, productId);
  mkdirSync(inputsDir, { recursive: true });
  return inputsDir;
}

export function loadKeywords(root: string, productId: string): KeywordExpansion | null {
  const keywordsPath = getKeywordsPath(root, productId);
  if (!existsSync(keywordsPath)) {
    return null;
  }
  const raw = JSON.parse(readFileSync(keywordsPath, "utf8"));
  return KeywordExpansionSchema.parse(raw);
}

export function saveKeywords(
  root: string,
  productId: string,
  input: KeywordExpansionInput
): KeywordExpansion {
  const { dimensions, search_queries } = KeywordExpansionWriteSchema.parse(input);
  const enabledSites = new Set(listExploreR2Sites(root).filter(site => site.enabled).map(site => site.id));
  const byRound: Record<string, number> = {};
  const byDimension: Record<string, number> = {};
  const queries = search_queries.map((query, index) => {
    if (query.site_id && !enabledSites.has(query.site_id)) {
      throw new Error(`第 ${index + 1} 条查询的 R2 站点未启用或不存在：${query.site_id}。可用站点：${[...enabledSites].join("、") || "无"}`);
    }
    byRound[query.round] = (byRound[query.round] ?? 0) + 1;
    byDimension[query.dimension] = (byDimension[query.dimension] ?? 0) + 1;
    return { ...query, id: `q_${String(index + 1).padStart(3, "0")}` };
  });

  const expansion: KeywordExpansion = {
    product_id: productId,
    generated_at: nowIso(),
    dimensions,
    search_queries: queries,
    stats: { total_queries: queries.length, by_round: byRound, by_dimension: byDimension },
  };

  const keywordsPath = getKeywordsPath(root, productId);
  mkdirSync(dirname(keywordsPath), { recursive: true });
  writeFileSync(keywordsPath, `${JSON.stringify(expansion, null, 2)}\n`, "utf8");
  return expansion;
}

export function getProjectRoot(): string {
  return findProjectRoot();
}
