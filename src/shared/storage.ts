import type { ReadSettings } from "./types";

const SETTINGS_KEY = "wordlens_read_settings_v1";

export const DEFAULT_SETTINGS: ReadSettings = {
  enabled: true,
  triggerKey: "Alt",
  skipTurkish: true,
  provider: "groq",
  groqApiKey: "",
  groqModel: "llama-3.1-8b-instant",
  geminiApiKey: "",
  geminiModel: "gemini-flash-lite-latest",
  useMockProvider: true,
};

let memorySettings: ReadSettings = { ...DEFAULT_SETTINGS };

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== "undefined" &&
    Boolean(chrome.storage) &&
    Boolean(chrome.storage.local)
  );
}

export async function getSettings(): Promise<ReadSettings> {
  if (!hasChromeStorage()) {
    return { ...memorySettings };
  }
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = result[SETTINGS_KEY] as Partial<ReadSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
  };
}

export async function updateSettings(
  patch: Partial<ReadSettings>,
): Promise<ReadSettings> {
  const current = await getSettings();
  const next: ReadSettings = { ...current, ...patch };
  if (!hasChromeStorage()) {
    memorySettings = { ...next };
    return next;
  }
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}
