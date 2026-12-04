import type {
  CefrLevel,
  OtherMeaningItem,
  ReadWordLookupRequest,
  ReadWordLookupResponse,
} from "../../shared/types";
import {
  buildContextualPrompt,
  parseReadAIResponseJson,
  SYSTEM_INSTRUCTION,
} from "./prompt";

export interface AIProvider {
  readonly name: string;
  lookupWord(req: ReadWordLookupRequest): Promise<ReadWordLookupResponse>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
}

export interface GeminiProviderOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface GroqProviderOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function extractApiErrorDetail(errBody: string): string {
  try {
    const parsed = JSON.parse(errBody) as {
      error?: { message?: string; status?: string };
    };
    const msg = parsed.error?.message?.trim();
    const status = parsed.error?.status?.trim();
    if (msg && status) return `${status}: ${msg}`;
    if (msg) return msg;
  } catch {
    // fallback to raw text
  }
  return errBody.replace(/\s+/g, " ").trim().slice(0, 180);
}

type ThinkingMode = "minimal" | "budget0" | "compat";
const modelThinkingModeCache = new Map<string, ThinkingMode>();

export function clearGeminiThinkingModeCache(): void {
  modelThinkingModeCache.clear();
}

export class GeminiProvider implements AIProvider {
  readonly name = "gemini";
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private lastSucceededModel: string;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || "gemini-flash-lite-latest";
    this.lastSucceededModel = this.model;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private buildUrl(modelId: string, useVertexExpress = false): string {
    const modelEnc = encodeURIComponent(modelId);
    const keyEnc = encodeURIComponent(this.apiKey);
    return useVertexExpress
      ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${modelEnc}:generateContent?key=${keyEnc}`
      : `https://generativelanguage.googleapis.com/v1beta/models/${modelEnc}:generateContent?key=${keyEnc}`;
  }

  private async discoverAvailableFlashModels(): Promise<string[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(this.apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const fetchFn = this.fetchImpl;
      const res = await fetchFn(url, {
        method: "GET",
        signal: controller.signal,
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        models?: Array<{
          name?: string;
          supportedGenerationMethods?: string[];
        }>;
      };
      const names = (data.models ?? [])
        .filter((m) =>
          m.supportedGenerationMethods?.includes("generateContent"),
        )
        .map((m) => (m.name ?? "").replace(/^models\//, ""))
        .filter(
          (id) =>
            id.startsWith("gemini-") &&
            !/(tts|image|embedding|audio|robotics|computer-use|vision|exp)/i.test(
              id,
            ),
        );

      const score = (id: string) => {
        if (id.includes("flash-lite")) return 0;
        if (id.includes("flash")) return 1;
        return 2;
      };
      return names.sort((a, b) => score(a) - score(b));
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private async callEndpoint(
    url: string,
    payload: string,
    req: ReadWordLookupRequest,
  ): Promise<
    | { ok: true; data: ReadWordLookupResponse }
    | { ok: false; status: number; error: Error }
  > {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const fetchFn = this.fetchImpl;
      const response = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: payload,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const detail = extractApiErrorDetail(errBody);
        const err = new Error(
          response.status === 429
            ? `Gemini API hız/kota sınırına ulaşıldı (429): ${detail || "Birkaç saniye sonra tekrar deneyin."}`
            : response.status === 400 ||
                response.status === 401 ||
                response.status === 403
              ? `API anahtarı veya istek reddedildi (${response.status}): ${detail || "Lütfen anahtarınızı kontrol edin."}`
              : `Gemini API hatası (${response.status}): ${detail}`,
        );
        return { ok: false, status: response.status, error: err };
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        return {
          ok: false,
          status: 502,
          error: new Error("Gemini API boş yanıt döndürdü."),
        };
      }

      return {
        ok: true,
        data: parseReadAIResponseJson(rawText, req.word),
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return {
          ok: false,
          status: 408,
          error: new Error(
            "AI yanıtı zaman aşımına uğradı. İnternet bağlantınızı kontrol edin.",
          ),
        };
      }
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err : new Error(String(err)),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async lookupWord(
    req: ReadWordLookupRequest,
  ): Promise<ReadWordLookupResponse> {
    if (!this.apiKey) {
      throw new Error(
        "Gemini API anahtarı girilmemiş. Eklenti ayarlarından anahtarınızı ekleyin veya Demo Modunu açın.",
      );
    }

    const baseBody = {
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: buildContextualPrompt(req) }],
        },
      ],
    };

    const minimalPayload = JSON.stringify({
      ...baseBody,
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 260,
        responseMimeType: "application/json",
        thinkingConfig: { thinkingLevel: "MINIMAL" },
      },
    });

    const budgetZeroPayload = JSON.stringify({
      ...baseBody,
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 260,
        responseMimeType: "application/json",
        thinkingConfig: { thinkingBudget: 0 },
      },
    });

    const compatPayload = JSON.stringify({
      ...baseBody,
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 320,
        responseMimeType: "application/json",
      },
    });

    const payloadForMode = (mode: ThinkingMode): string => {
      if (mode === "minimal") return minimalPayload;
      if (mode === "budget0") return budgetZeroPayload;
      return compatPayload;
    };

    const callFastOrCompat = async (modelId: string, url: string) => {
      const cachedMode = modelThinkingModeCache.get(modelId);
      if (cachedMode) {
        return this.callEndpoint(url, payloadForMode(cachedMode), req);
      }

      const resMinimal = await this.callEndpoint(url, minimalPayload, req);
      if (resMinimal.ok) {
        modelThinkingModeCache.set(modelId, "minimal");
        return resMinimal;
      }
      if (resMinimal.status !== 400) return resMinimal;

      const resBudget = await this.callEndpoint(url, budgetZeroPayload, req);
      if (resBudget.ok) {
        modelThinkingModeCache.set(modelId, "budget0");
        return resBudget;
      }
      if (resBudget.status !== 400) return resBudget;

      const resCompat = await this.callEndpoint(url, compatPayload, req);
      if (resCompat.ok) {
        modelThinkingModeCache.set(modelId, "compat");
      }
      return resCompat;
    };

    const initialModels = Array.from(
      new Set([
        this.model,
        "gemini-flash-lite-latest",
        "gemini-flash-latest",
      ]),
    );

    let lastError: Error | null = null;
    const triedModels = new Set<string>();

    for (const modelId of initialModels) {
      triedModels.add(modelId);
      const res = await callFastOrCompat(modelId, this.buildUrl(modelId, false));
      if (res.ok) {
        this.lastSucceededModel = modelId;
        return res.data;
      }
      lastError = res.error;

      if (this.apiKey.startsWith("AQ.") && [401, 403].includes(res.status)) {
        const vRes = await callFastOrCompat(
          modelId,
          this.buildUrl(modelId, true),
        );
        if (vRes.ok) {
          this.lastSucceededModel = modelId;
          return vRes.data;
        }
        lastError = vRes.error;
      }

      if (![404, 429, 500, 503].includes(res.status)) {
        throw lastError;
      }
    }

    const discovered = await this.discoverAvailableFlashModels();
    for (const modelId of discovered.slice(0, 3)) {
      if (triedModels.has(modelId)) continue;
      triedModels.add(modelId);
      const res = await callFastOrCompat(modelId, this.buildUrl(modelId, false));
      if (res.ok) {
        this.lastSucceededModel = modelId;
        return res.data;
      }
      lastError = res.error;
    }

    throw lastError ?? new Error("Gemini API isteği başarısız oldu.");
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (!this.apiKey) {
      return { ok: false, message: "Gemini API anahtarı boş." };
    }
    try {
      const res = await this.lookupWord({
        word: "charged",
        sentence: "Police charged him with fraud after the investigation.",
      });
      return {
        ok: true,
        message: `Bağlantı başarılı (${this.lastSucceededModel}) — örnek: "${res.word}" → "${res.contextualMeaningTr}"`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Bağlantı başarısız.",
      };
    }
  }
}

export class GroqProvider implements AIProvider {
  readonly name = "groq";
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GroqProviderOptions) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || "llama-3.1-8b-instant";
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async lookupWord(
    req: ReadWordLookupRequest,
  ): Promise<ReadWordLookupResponse> {
    if (!this.apiKey) {
      throw new Error(
        "Groq API anahtarı girilmemiş. console.groq.com adresinden ücretsiz anahtar alıp ayarlara ekleyin.",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const fetchFn = this.fetchImpl;
      const response = await fetchFn(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: this.model,
            temperature: 0.1,
            max_tokens: 260,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: SYSTEM_INSTRUCTION },
              { role: "user", content: buildContextualPrompt(req) },
            ],
          }),
        },
      );

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const detail = extractApiErrorDetail(errBody);
        if (response.status === 401 || response.status === 403) {
          throw new Error(
            `Groq API anahtarı geçersiz (${response.status}): ${detail || "Anahtarınızı kontrol edin."}`,
          );
        }
        if (response.status === 429) {
          throw new Error(
            `Groq hız sınırına ulaşıldı (429): ${detail || "Birkaç saniye sonra tekrar deneyin."}`,
          );
        }
        throw new Error(`Groq API hatası (${response.status}): ${detail}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };

      const rawText = data.choices?.[0]?.message?.content;
      if (!rawText) {
        throw new Error("Groq API boş yanıt döndürdü.");
      }

      return parseReadAIResponseJson(rawText, req.word);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new Error(
          "Groq yanıtı zaman aşımına uğradı. İnternet bağlantınızı kontrol edin.",
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (!this.apiKey) {
      return { ok: false, message: "Groq API anahtarı boş." };
    }
    try {
      const res = await this.lookupWord({
        word: "charged",
        sentence: "Police charged him with fraud after the investigation.",
      });
      return {
        ok: true,
        message: `Bağlantı başarılı (${this.model}) — örnek: "${res.word}" → "${res.contextualMeaningTr}"`,
      };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error ? err.message : "Groq bağlantısı başarısız.",
      };
    }
  }
}

interface MockEntry {
  lemma?: string;
  detectedLang: string;
  partOfSpeech: string;
  level: CefrLevel;
  contextualMeaningTr: string;
  contextUsageNote?: string;
  otherMeanings: OtherMeaningItem[];
}

const MOCK_DICTIONARY: Record<string, MockEntry> = {
  charged: {
    lemma: "charge",
    detectedLang: "en",
    partOfSpeech: "fiil",
    level: "B1",
    contextualMeaningTr: "suçlamak, itham etmek",
    otherMeanings: [
      { domain: "Teknoloji", meaningTr: "şarj etmek" },
      { domain: "Finans", meaningTr: "ücret talep etmek, masraf" },
      { domain: "Günlük", meaningTr: "sorumluluk, görev" },
    ],
  },
  fraud: {
    detectedLang: "en",
    partOfSpeech: "isim",
    level: "B2",
    contextualMeaningTr: "dolandırıcılık, sahtekârlık",
    otherMeanings: [
      { domain: "Günlük", meaningTr: "sahtekâr kişi" },
      { domain: "Hukuk", meaningTr: "hileli işlem" },
    ],
  },
  investigation: {
    lemma: "investigate",
    detectedLang: "en",
    partOfSpeech: "isim",
    level: "B2",
    contextualMeaningTr: "soruşturma, tahkikat",
    otherMeanings: [
      { domain: "Akademik", meaningTr: "bilimsel araştırma, inceleme" },
    ],
  },
  resilient: {
    detectedLang: "en",
    partOfSpeech: "sıfat",
    level: "C1",
    contextualMeaningTr: "dayanıklı, çabuk toparlanan",
    otherMeanings: [
      { domain: "Teknoloji", meaningTr: "hata toleranslı, kesintiye dirençli" },
      { domain: "Malzeme", meaningTr: "esnek, eski hâline dönebilen" },
    ],
  },
  yield: {
    detectedLang: "en",
    partOfSpeech: "fiil",
    level: "B2",
    contextualMeaningTr: "sonuç vermek, üretmek",
    otherMeanings: [
      { domain: "Finans", meaningTr: "getiri, faiz oranı" },
      { domain: "Trafik", meaningTr: "yol vermek" },
      { domain: "Günlük", meaningTr: "boyun eğmek, teslim olmak" },
    ],
  },
  scale: {
    detectedLang: "en",
    partOfSpeech: "fiil",
    level: "B2",
    contextualMeaningTr: "ölçeklendirmek, büyütmek",
    otherMeanings: [
      { domain: "Günlük", meaningTr: "terazi, tartı" },
      { domain: "Coğrafya", meaningTr: "ölçek, oran" },
      { domain: "Biyoloji", meaningTr: "pul (balık/sürüngen)" },
    ],
  },
  entwicklung: {
    detectedLang: "de",
    partOfSpeech: "isim",
    level: "B1",
    contextualMeaningTr: "gelişim, geliştirme",
    otherMeanings: [
      { domain: "Teknoloji", meaningTr: "yazılım/ürün geliştirme" },
      { domain: "Ekonomi", meaningTr: "piyasa gidişatı, eğilim" },
    ],
  },
  nachhaltig: {
    detectedLang: "de",
    partOfSpeech: "sıfat",
    level: "B2",
    contextualMeaningTr: "sürdürülebilir",
    otherMeanings: [
      { domain: "Günlük", meaningTr: "kalıcı, uzun vadeli" },
    ],
  },
  übernehmen: {
    detectedLang: "de",
    partOfSpeech: "fiil",
    level: "B2",
    contextualMeaningTr: "üstlenmek, devralmak",
    otherMeanings: [
      { domain: "Finans", meaningTr: "şirket satın almak / devralmak" },
      { domain: "Günlük", meaningTr: "masrafı karşılamak" },
    ],
  },
  économie: {
    detectedLang: "fr",
    partOfSpeech: "isim",
    level: "B1",
    contextualMeaningTr: "ekonomi, iktisat",
    otherMeanings: [
      { domain: "Günlük", meaningTr: "tasarruf, birikim" },
    ],
  },
  développement: {
    detectedLang: "fr",
    partOfSpeech: "isim",
    level: "B1",
    contextualMeaningTr: "gelişme, kalkınma",
    otherMeanings: [
      { domain: "Teknoloji", meaningTr: "yazılım geliştirme" },
    ],
  },
};

export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  private readonly artificialDelayMs: number;

  constructor(artificialDelayMs = 20) {
    this.artificialDelayMs = artificialDelayMs;
  }

  async lookupWord(
    req: ReadWordLookupRequest,
  ): Promise<ReadWordLookupResponse> {
    if (this.artificialDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.artificialDelayMs));
    }

    const norm = req.word.trim().toLocaleLowerCase("en-US");
    const lowerSentence = req.sentence.toLowerCase();

    // Context-sensitive demo override for "charged" in battery/tech context
    if (
      norm === "charged" &&
      /(battery|phone|laptop|device|volt)/i.test(lowerSentence)
    ) {
      return {
        word: req.word,
        lemma: "charge",
        detectedLang: "en",
        partOfSpeech: "fiil",
        level: "B1",
        contextualMeaningTr: "şarj etmek",
        otherMeanings: [
          { domain: "Hukuk", meaningTr: "suçlamak, itham etmek" },
          { domain: "Finans", meaningTr: "ücret talep etmek, masraf" },
          { domain: "Günlük", meaningTr: "sorumluluk, görev" },
        ],
      };
    }

    const found = MOCK_DICTIONARY[norm];
    if (found) {
      return {
        word: req.word,
        ...found,
      };
    }

    // Guess rough language for unknown demo words
    const detectedLang = /[äöüß]/i.test(req.sentence)
      ? "de"
      : /[éèêàçœ]/i.test(req.sentence)
        ? "fr"
        : "en";

    return {
      word: req.word,
      detectedLang,
      partOfSpeech: "kelime",
      level: "B1",
      contextualMeaningTr: `"${req.word}" (demo bağlamsal karşılık)`,
      otherMeanings: [
        { domain: "Günlük", meaningTr: "demo alternatif anlam" },
      ],
    };
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    return {
      ok: true,
      message: "Demo (Mock) AI modu aktif — yerel çok dilli test sözlüğü çalışıyor.",
    };
  }
}
