export type CefrLevel = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

export type AIProviderKind = "groq" | "gemini";

export type TriggerKey = "Alt" | "Shift";

export interface OtherMeaningItem {
  domain: string;
  meaningTr: string;
}

export interface ReadWordLookupRequest {
  word: string;
  sentence: string;
}

export interface ReadWordLookupResponse {
  word: string;
  lemma?: string;
  detectedLang: string;
  partOfSpeech: string;
  level?: CefrLevel;
  contextualMeaningTr: string;
  contextUsageNote?: string;
  otherMeanings: OtherMeaningItem[];
  fromCache?: boolean;
}

export interface ReadSettings {
  enabled: boolean;
  triggerKey: TriggerKey;
  skipTurkish: boolean;
  provider: AIProviderKind;
  groqApiKey: string;
  groqModel: string;
  geminiApiKey: string;
  geminiModel: string;
  useMockProvider: boolean;
}

export type RuntimeMessage =
  | { type: "LOOKUP_WORD"; payload: ReadWordLookupRequest }
  | { type: "GET_SETTINGS" }
  | { type: "UPDATE_SETTINGS"; payload: Partial<ReadSettings> }
  | {
      type: "TEST_CONNECTION";
      payload?: {
        provider?: AIProviderKind;
        apiKey?: string;
        model?: string;
      };
    }
  | { type: "CLEAR_CACHE" };

export type RuntimeResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };
