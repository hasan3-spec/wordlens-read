import { getSettings, updateSettings } from "../shared/storage";
import type {
  AIProviderKind,
  ReadWordLookupRequest,
  ReadWordLookupResponse,
  RuntimeMessage,
  RuntimeResponse,
} from "../shared/types";
import {
  GeminiProvider,
  GroqProvider,
  MockAIProvider,
  type AIProvider,
} from "./ai/providers";
import { buildCacheKey, LookupCache } from "./cache";

const cache = new LookupCache();
const inFlightLookups = new Map<string, Promise<ReadWordLookupResponse>>();

async function resolveProvider(
  overrideProvider?: AIProviderKind,
  overrideApiKey?: string,
  overrideModel?: string,
): Promise<AIProvider> {
  const settings = await getSettings();
  if (settings.useMockProvider && !overrideApiKey) {
    return new MockAIProvider();
  }
  const activeProvider = overrideProvider ?? settings.provider;
  if (activeProvider === "groq") {
    return new GroqProvider({
      apiKey: overrideApiKey ?? settings.groqApiKey,
      model: overrideModel ?? settings.groqModel,
    });
  }
  return new GeminiProvider({
    apiKey: overrideApiKey ?? settings.geminiApiKey,
    model: overrideModel ?? settings.geminiModel,
  });
}

async function handleLookup(
  req: ReadWordLookupRequest,
): Promise<ReadWordLookupResponse> {
  const key = buildCacheKey(req.word, req.sentence);
  const cached = await cache.get(key);
  if (cached) {
    return cached;
  }

  const existingPromise = inFlightLookups.get(key);
  if (existingPromise) {
    return existingPromise;
  }

  const lookupPromise = (async () => {
    const provider = await resolveProvider();
    const result = await provider.lookupWord(req);
    await cache.set(key, result);
    return { ...result, fromCache: false };
  })();

  inFlightLookups.set(key, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    inFlightLookups.delete(key);
  }
}

export async function handleRuntimeMessage(
  message: RuntimeMessage,
): Promise<RuntimeResponse> {
  try {
    switch (message.type) {
      case "LOOKUP_WORD": {
        const data = await handleLookup(message.payload);
        return { ok: true, data };
      }
      case "GET_SETTINGS": {
        const settings = await getSettings();
        return { ok: true, data: settings };
      }
      case "UPDATE_SETTINGS": {
        const next = await updateSettings(message.payload);
        return { ok: true, data: next };
      }
      case "TEST_CONNECTION": {
        const provider = await resolveProvider(
          message.payload?.provider,
          message.payload?.apiKey,
          message.payload?.model,
        );
        const result = await provider.testConnection();
        return { ok: true, data: result };
      }
      case "CLEAR_CACHE": {
        await cache.clear();
        return { ok: true, data: true };
      }
      default:
        return { ok: false, error: "Bilinmeyen mesaj türü." };
    }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Beklenmeyen bir hata oluştu.",
    };
  }
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener(
    (message: RuntimeMessage, _sender, sendResponse) => {
      handleRuntimeMessage(message).then(sendResponse);
      return true;
    },
  );
}
