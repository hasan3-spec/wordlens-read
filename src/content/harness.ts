import { MockAIProvider } from "../background/ai/providers";
import { buildCacheKey, LookupCache } from "../background/cache";
import { DEFAULT_SETTINGS } from "../shared/storage";
import type { ReadSettings, ReadWordLookupRequest } from "../shared/types";
import { ReaderOverlayController } from "./ui/readerOverlay";

declare global {
  interface Window {
    __WORDLENS_READ_HARNESS__?: {
      controller: ReaderOverlayController;
      getLookupCount: () => number;
      getLastRequest: () => ReadWordLookupRequest | null;
      updateSettings: (patch: Partial<ReadSettings>) => void;
    };
  }
}

const provider = new MockAIProvider(10);
const cache = new LookupCache();
let settings: ReadSettings = { ...DEFAULT_SETTINGS };
let lookupCount = 0;
let lastRequest: ReadWordLookupRequest | null = null;

const controller = new ReaderOverlayController({
  settings,
  debounceMs: 30,
  lookupWord: async (req) => {
    lookupCount++;
    lastRequest = req;
    const key = buildCacheKey(req.word, req.sentence);
    const cached = await cache.get(key);
    if (cached) return cached;
    const res = await provider.lookupWord(req);
    await cache.set(key, res);
    return { ...res, fromCache: false };
  },
});

window.__WORDLENS_READ_HARNESS__ = {
  controller,
  getLookupCount: () => lookupCount,
  getLastRequest: () => lastRequest,
  updateSettings: (patch) => {
    settings = { ...settings, ...patch };
    controller.updateSettings(settings);
  },
};
