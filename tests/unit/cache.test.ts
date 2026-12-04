import { describe, expect, it } from "vitest";
import { buildCacheKey, LookupCache } from "../../src/background/cache";
import type { ReadWordLookupResponse } from "../../src/shared/types";

describe("LookupCache", () => {
  it("normalizes whitespace and case in cache keys and distinguishes contexts", () => {
    const k1 = buildCacheKey("Charged", "Police  charged him with fraud.");
    const k2 = buildCacheKey("charged", "police charged him with fraud.");
    const k3 = buildCacheKey("charged", "She charged her battery.");

    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });

  it("stores, retrieves with fromCache=true, and clears entries", async () => {
    const cache = new LookupCache();
    const key = buildCacheKey("charged", "Police charged him with fraud.");
    const sample: ReadWordLookupResponse = {
      word: "charged",
      lemma: "charge",
      detectedLang: "en",
      partOfSpeech: "fiil",
      level: "B1",
      contextualMeaningTr: "suçlamak, itham etmek",
      otherMeanings: [{ domain: "Teknoloji", meaningTr: "şarj etmek" }],
    };

    expect(await cache.get(key)).toBeNull();
    await cache.set(key, sample);

    const hit = await cache.get(key);
    expect(hit).not.toBeNull();
    expect(hit?.fromCache).toBe(true);
    expect(hit?.contextualMeaningTr).toBe("suçlamak, itham etmek");

    await cache.clear();
    expect(await cache.get(key)).toBeNull();
  });
});
