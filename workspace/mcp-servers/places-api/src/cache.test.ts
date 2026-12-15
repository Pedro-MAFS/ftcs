import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  buildDetailsCacheKey,
  buildSearchCacheKey,
  readDetailsCache,
  readSearchCache,
  writeDetailsCache,
  writeSearchCache,
} from "./cache.js";
import { TEXT_SEARCH_FIELD_MASK } from "./field-masks.js";

test("search cache key includes regionCode and pageSize", () => {
  const a = buildSearchCacheKey("q", "en", "DE", 20);
  const b = buildSearchCacheKey("q", "en", "", 20);
  const c = buildSearchCacheKey("q", "en", "DE", 10);
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test("search cache read/write roundtrip preserves optional websiteUri", () => {
  const root = mkdtempSync(join(tmpdir(), "ftcs-places-search-cache-"));
  try {
    mkdirSync(join(root, "data", "cache", "places", "search"), { recursive: true });
    const places = [
      {
        placeId: "ChIJ1",
        displayName: "Shop",
        formattedAddress: "Addr",
        types: ["store"],
        websiteUri: "https://shop.example.de/",
      },
      {
        placeId: "ChIJ2",
        displayName: "No Site",
        formattedAddress: "Addr 2",
        types: ["store"],
      },
    ];

    writeSearchCache(root, "München flooring", "de", "DE", 20, "custom", places);
    const cached = readSearchCache(root, "München flooring", "de", "DE", 20);
    assert.ok(cached);
    assert.equal(cached?.fieldMask, TEXT_SEARCH_FIELD_MASK);
    assert.equal(cached?.places[0]?.placeId, "ChIJ1");
    assert.equal(cached?.places[0]?.websiteUri, "https://shop.example.de/");
    assert.equal(cached?.places[1]?.placeId, "ChIJ2");
    assert.equal(cached?.places[1]?.websiteUri, undefined);
    assert.equal(cached?.provider, "custom");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("legacy Pro search cache is not reused as Enterprise result", () => {
  const root = mkdtempSync(join(tmpdir(), "ftcs-places-search-legacy-"));
  try {
    const cacheDir = join(root, "data", "cache", "places", "search");
    mkdirSync(cacheDir, { recursive: true });
    const now = Date.now();
    const legacyProMask =
      "places.id,places.displayName,places.formattedAddress,places.types,places.businessStatus";

    // 1. Legacy file written before fieldMask was part of the cache key/entry
    const legacyKey = createHash("sha256").update("flooring|de|DE|20").digest("hex");
    writeFileSync(
      join(cacheDir, `${legacyKey}.json`),
      JSON.stringify({
        textQuery: "flooring",
        languageCode: "de",
        regionCode: "DE",
        pageSize: 20,
        provider: "custom",
        cached_at: new Date(now).toISOString(),
        expires_at: new Date(now + 3600_000).toISOString(),
        places: [
          {
            placeId: "ChIJlegacy",
            displayName: "Legacy Shop",
            formattedAddress: "Addr",
            types: ["store"],
          },
        ],
      }),
      "utf8",
    );

    assert.notEqual(buildSearchCacheKey("flooring", "de", "DE", 20), legacyKey);
    assert.equal(readSearchCache(root, "flooring", "de", "DE", 20), null);

    // 2. Entry written under an older Pro mask does not match Enterprise reads
    writeSearchCache(
      root,
      "flooring",
      "de",
      "DE",
      20,
      "custom",
      [
        {
          placeId: "ChIJpro",
          displayName: "Pro Shop",
          formattedAddress: "Addr",
          types: ["store"],
        },
      ],
      legacyProMask,
    );
    assert.notEqual(
      buildSearchCacheKey("flooring", "de", "DE", 20, legacyProMask),
      buildSearchCacheKey("flooring", "de", "DE", 20, TEXT_SEARCH_FIELD_MASK),
    );
    assert.equal(readSearchCache(root, "flooring", "de", "DE", 20), null);

    // 3. Even if a file exists at the current key path without matching fieldMask, reject it
    const currentKey = buildSearchCacheKey("flooring", "de", "DE", 20);
    writeFileSync(
      join(cacheDir, `${currentKey}.json`),
      JSON.stringify({
        textQuery: "flooring",
        languageCode: "de",
        regionCode: "DE",
        pageSize: 20,
        provider: "custom",
        cached_at: new Date(now).toISOString(),
        expires_at: new Date(now + 3600_000).toISOString(),
        places: [],
      }),
      "utf8",
    );
    assert.equal(readSearchCache(root, "flooring", "de", "DE", 20), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("details cache read/write roundtrip", () => {
  const root = mkdtempSync(join(tmpdir(), "ftcs-places-details-cache-"));
  try {
    mkdirSync(join(root, "data", "cache", "places", "details"), { recursive: true });
    writeDetailsCache(root, "ChIJ1", "de", "custom", {
      displayName: "Shop",
      formattedAddress: "Addr",
      types: ["store"],
      websiteUri: "https://example.com/",
    });

    const key = buildDetailsCacheKey("ChIJ1", "de");
    assert.ok(key.length > 10);

    const cached = readDetailsCache(root, "ChIJ1", "de");
    assert.ok(cached);
    assert.equal(cached?.websiteUri, "https://example.com/");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("search cache miss when pageSize differs", () => {
  const root = mkdtempSync(join(tmpdir(), "ftcs-places-search-miss-"));
  try {
    mkdirSync(join(root, "data", "cache", "places", "search"), { recursive: true });
    writeSearchCache(root, "q", "en", "US", 20, "custom", [
      {
        placeId: "x",
        displayName: "X",
        formattedAddress: "A",
        types: [],
      },
    ]);
    assert.equal(readSearchCache(root, "q", "en", "US", 10), null);
    assert.equal(readSearchCache(root, "q", "en", "US", 40), null);

    writeSearchCache(root, "q", "en", "US", 40, "custom", [
      {
        placeId: "y",
        displayName: "Y",
        formattedAddress: "B",
        types: [],
      },
    ]);
    assert.equal(readSearchCache(root, "q", "en", "US", 20)?.places[0]?.placeId, "x");
    assert.equal(readSearchCache(root, "q", "en", "US", 40)?.places[0]?.placeId, "y");
    assert.notEqual(buildSearchCacheKey("q", "en", "US", 20), buildSearchCacheKey("q", "en", "US", 40));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
