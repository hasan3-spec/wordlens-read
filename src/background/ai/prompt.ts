import type {
  CefrLevel,
  OtherMeaningItem,
  ReadWordLookupRequest,
  ReadWordLookupResponse,
} from "../../shared/types";

const VALID_LEVELS = new Set<CefrLevel>(["A1", "A2", "B1", "B2", "C1", "C2"]);

export const SYSTEM_INSTRUCTION = [
  "You are a concise multilingual contextual dictionary for Turkish-speaking readers.",
  "Given a single target word and the sentence containing it (in any foreign language: EN, DE, FR, ES, JA, etc.), return ONLY valid JSON with these exact keys:",
  "{",
  '  "word": string (the target word as given),',
  '  "lemma": string (dictionary base/root form in source language, omit if identical to word),',
  '  "detectedLang": string (2-letter ISO-639-1 code in lowercase, e.g. "en", "de", "fr", "es", "ja"),',
  '  "partOfSpeech": string (short Turkish label: "fiil", "isim", "sıfat", "zarf", "edat", "bağlaç", "deyim"),',
  '  "level": "A1"|"A2"|"B1"|"B2"|"C1"|"C2",',
  '  "contextualMeaningTr": string (accurate natural Turkish meaning in THIS exact sentence, concise, max 6 words),',
  '  "contextUsageNote": string (optional, max 10 Turkish words ONLY if figurative/idiomatic nuance exists),',
  '  "otherMeanings": [{"domain": string, "meaningTr": string}] (0 to 3 other popular meanings in different domains like "Teknoloji", "Finans", "Günlük", "Hukuk", "Tıp", "Akademik"; exclude the contextual meaning)',
  "}",
  "Rules: Output pure JSON only. No markdown fences, no commentary.",
].join("\n");

export function buildContextualPrompt(req: ReadWordLookupRequest): string {
  const cleanWord = req.word.trim();
  const cleanSentence = req.sentence.trim().slice(0, 320);
  return `Target word: "${cleanWord}"\nSentence: "${cleanSentence}"`;
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeLang(raw: unknown): string {
  if (typeof raw !== "string") return "en";
  const cleaned = raw.trim().toLowerCase().slice(0, 5);
  return /^[a-z]{2,3}(?:-[a-z]{2})?$/.test(cleaned) ? cleaned : "en";
}

function normalizeLevel(raw: unknown): CefrLevel | undefined {
  if (typeof raw !== "string") return undefined;
  const upper = raw.trim().toUpperCase() as CefrLevel;
  return VALID_LEVELS.has(upper) ? upper : undefined;
}

function normalizeOtherMeanings(raw: unknown): OtherMeaningItem[] {
  if (!Array.isArray(raw)) return [];
  const items: OtherMeaningItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const domain =
      typeof obj.domain === "string" ? obj.domain.trim().slice(0, 32) : "";
    const meaningTr =
      typeof obj.meaningTr === "string"
        ? obj.meaningTr.trim().slice(0, 80)
        : "";
    if (domain && meaningTr) {
      items.push({ domain, meaningTr });
    }
    if (items.length >= 3) break;
  }
  return items;
}

export function parseReadAIResponseJson(
  rawText: string,
  fallbackWord: string,
): ReadWordLookupResponse {
  const cleaned = stripMarkdownFences(rawText);
  let parsed: Record<string, unknown>;

  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<
        string,
        unknown
      >;
    } else {
      throw new Error("AI yanıtı geçerli JSON formatında değil.");
    }
  }

  const word =
    typeof parsed.word === "string" && parsed.word.trim()
      ? parsed.word.trim()
      : fallbackWord;

  const rawLemma =
    typeof parsed.lemma === "string" ? parsed.lemma.trim() : undefined;
  const lemma =
    rawLemma && rawLemma.toLowerCase() !== word.toLowerCase()
      ? rawLemma
      : undefined;

  const contextualMeaningTr =
    typeof parsed.contextualMeaningTr === "string" &&
    parsed.contextualMeaningTr.trim()
      ? parsed.contextualMeaningTr.trim()
      : "";

  if (!contextualMeaningTr) {
    throw new Error("AI yanıtında bağlamsal Türkçe anlam bulunamadı.");
  }

  const partOfSpeech =
    typeof parsed.partOfSpeech === "string" && parsed.partOfSpeech.trim()
      ? parsed.partOfSpeech.trim()
      : "kelime";

  const contextUsageNote =
    typeof parsed.contextUsageNote === "string" &&
    parsed.contextUsageNote.trim()
      ? parsed.contextUsageNote.trim()
      : undefined;

  return {
    word,
    lemma,
    detectedLang: normalizeLang(parsed.detectedLang),
    partOfSpeech,
    level: normalizeLevel(parsed.level),
    contextualMeaningTr,
    contextUsageNote,
    otherMeanings: normalizeOtherMeanings(parsed.otherMeanings),
  };
}
