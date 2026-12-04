import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseReadAIResponseJson } from "../../src/background/ai/prompt";
import {
  clearGeminiThinkingModeCache,
  GeminiProvider,
  GroqProvider,
  MockAIProvider,
} from "../../src/background/ai/providers";

describe("prompt & providers", () => {
  beforeEach(() => {
    clearGeminiThinkingModeCache();
  });

  it("parses fenced JSON, normalizes fields, and caps otherMeanings to 3", () => {
    const raw = `\`\`\`json
    {
      "word": "charged",
      "lemma": "charge",
      "detectedLang": "EN",
      "partOfSpeech": "fiil",
      "level": "b1",
      "contextualMeaningTr": "suçlamak, itham etmek",
      "otherMeanings": [
        { "domain": "Teknoloji", "meaningTr": "şarj etmek" },
        { "domain": "Finans", "meaningTr": "ücret talep etmek" },
        { "domain": "Günlük", "meaningTr": "sorumluluk" },
        { "domain": "Askeri", "meaningTr": "hücum etmek" }
      ]
    }
    \`\`\``;

    const parsed = parseReadAIResponseJson(raw, "charged");
    expect(parsed.word).toBe("charged");
    expect(parsed.lemma).toBe("charge");
    expect(parsed.detectedLang).toBe("en");
    expect(parsed.level).toBe("B1");
    expect(parsed.contextualMeaningTr).toBe("suçlamak, itham etmek");
    expect(parsed.otherMeanings).toHaveLength(3);
  });

  it("GeminiProvider sends MINIMAL thinkingConfig and discovers live models via ListModels on 404", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/models?key=")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-flash-lite",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("gemini-2.5-flash-lite")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          generationConfig?: { thinkingConfig?: { thinkingLevel?: string } };
        };
        expect(body.generationConfig?.thinkingConfig?.thinkingLevel).toBe(
          "MINIMAL",
        );
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        word: "charged",
                        lemma: "charge",
                        detectedLang: "en",
                        partOfSpeech: "fiil",
                        level: "B1",
                        contextualMeaningTr: "suçlamak, itham etmek",
                        otherMeanings: [
                          { domain: "Teknoloji", meaningTr: "şarj etmek" },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ error: { message: "Not found" } }), {
        status: 404,
      });
    });

    const provider = new GeminiProvider({
      apiKey: "AIza-test-key",
      model: "gemini-nonexistent-test",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const res = await provider.lookupWord({
      word: "charged",
      sentence: "Police charged him with fraud.",
    });

    expect(res.contextualMeaningTr).toBe("suçlamak, itham etmek");
    expect(res.otherMeanings[0]?.domain).toBe("Teknoloji");
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]).includes("/models?key=")),
    ).toBe(true);
  });

  it("GroqProvider calls chat/completions with Bearer token and json_object format", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.groq.com/openai/v1/chat/completions");
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer gsk_test");
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        model?: string;
        response_format?: { type?: string };
      };
      expect(body.model).toBe("llama-3.1-8b-instant");
      expect(body.response_format?.type).toBe("json_object");

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  word: "Entwicklung",
                  detectedLang: "de",
                  partOfSpeech: "isim",
                  level: "B1",
                  contextualMeaningTr: "gelişim, geliştirme",
                  otherMeanings: [
                    { domain: "Teknoloji", meaningTr: "yazılım geliştirme" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const provider = new GroqProvider({
      apiKey: "gsk_test",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const res = await provider.lookupWord({
      word: "Entwicklung",
      sentence: "Die nachhaltige Entwicklung erfordert neue Konzepte.",
    });

    expect(res.detectedLang).toBe("de");
    expect(res.contextualMeaningTr).toBe("gelişim, geliştirme");
  });

  it("MockAIProvider returns context-aware meanings across EN, DE and FR", async () => {
    const mock = new MockAIProvider(0);

    const legal = await mock.lookupWord({
      word: "charged",
      sentence: "Police charged him with fraud after the investigation.",
    });
    expect(legal.contextualMeaningTr).toContain("suçlamak");
    expect(legal.otherMeanings.some((m) => m.domain === "Teknoloji")).toBe(true);

    const battery = await mock.lookupWord({
      word: "charged",
      sentence: "She charged the laptop battery before the flight.",
    });
    expect(battery.contextualMeaningTr).toContain("şarj etmek");

    const de = await mock.lookupWord({
      word: "Entwicklung",
      sentence: "Die nachhaltige Entwicklung erfordert neue Konzepte.",
    });
    expect(de.detectedLang).toBe("de");
    expect(de.contextualMeaningTr).toContain("gelişim");
  });
});
