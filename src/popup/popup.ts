import { DEFAULT_SETTINGS } from "../shared/storage";
import type {
  AIProviderKind,
  ReadSettings,
  RuntimeMessage,
  RuntimeResponse,
  TriggerKey,
} from "../shared/types";

function sendMessage<T>(message: RuntimeMessage): Promise<RuntimeResponse<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res: RuntimeResponse<T>) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error: chrome.runtime.lastError.message ?? "İletişim hatası.",
        });
        return;
      }
      resolve(res ?? { ok: false, error: "Yanıt alınamadı." });
    });
  });
}

const enabledInput = document.getElementById("enabledInput") as HTMLInputElement;
const triggerKeySelect = document.getElementById(
  "triggerKeySelect",
) as HTMLSelectElement;
const skipTurkishInput = document.getElementById(
  "skipTurkishInput",
) as HTMLInputElement;
const mockModeInput = document.getElementById(
  "mockModeInput",
) as HTMLInputElement;
const providerFields = document.getElementById(
  "providerFields",
) as HTMLDivElement;
const providerSelect = document.getElementById(
  "providerSelect",
) as HTMLSelectElement;
const apiKeyLabel = document.getElementById("apiKeyLabel") as HTMLLabelElement;
const apiKeyInput = document.getElementById("apiKeyInput") as HTMLInputElement;
const toggleKeyBtn = document.getElementById(
  "toggleKeyBtn",
) as HTMLButtonElement;
const modelInput = document.getElementById("modelInput") as HTMLInputElement;
const testBtn = document.getElementById("testBtn") as HTMLButtonElement;
const clearCacheBtn = document.getElementById(
  "clearCacheBtn",
) as HTMLButtonElement;
const statusPill = document.getElementById("statusPill") as HTMLSpanElement;
const feedbackEl = document.getElementById("feedback") as HTMLDivElement;

let state: ReadSettings = { ...DEFAULT_SETTINGS };

function setFeedback(text: string, kind: "ok" | "err" | "neutral" = "neutral") {
  feedbackEl.textContent = text;
  feedbackEl.className = `feedback${kind === "neutral" ? "" : ` ${kind}`}`;
}

function renderProviderFields(): void {
  const isGroq = state.provider === "groq";
  apiKeyLabel.textContent = isGroq
    ? "Groq API Anahtarı"
    : "Gemini API Anahtarı";
  apiKeyInput.placeholder = isGroq ? "gsk_..." : "AIza... veya AQ...";
  apiKeyInput.value = isGroq ? state.groqApiKey : state.geminiApiKey;
  modelInput.placeholder = isGroq
    ? "llama-3.1-8b-instant"
    : "gemini-flash-lite-latest";
  modelInput.value = isGroq ? state.groqModel : state.geminiModel;
  providerFields.classList.toggle("dimmed", state.useMockProvider);
}

function renderAll(): void {
  enabledInput.checked = state.enabled;
  triggerKeySelect.value = state.triggerKey;
  skipTurkishInput.checked = state.skipTurkish;
  mockModeInput.checked = state.useMockProvider;
  providerSelect.value = state.provider;

  statusPill.textContent = state.enabled ? "Aktif" : "Kapalı";
  statusPill.className = `pill ${state.enabled ? "pill-on" : "pill-off"}`;

  renderProviderFields();
}

async function savePatch(patch: Partial<ReadSettings>): Promise<void> {
  state = { ...state, ...patch };
  renderAll();
  const res = await sendMessage<ReadSettings>({
    type: "UPDATE_SETTINGS",
    payload: patch,
  });
  if (res.ok) {
    state = res.data;
    renderAll();
  } else {
    setFeedback(res.error, "err");
  }
}

async function init(): Promise<void> {
  const res = await sendMessage<ReadSettings>({ type: "GET_SETTINGS" });
  if (res.ok) {
    state = res.data;
  }
  renderAll();
}

enabledInput.addEventListener("change", () => {
  void savePatch({ enabled: enabledInput.checked });
});

triggerKeySelect.addEventListener("change", () => {
  void savePatch({ triggerKey: triggerKeySelect.value as TriggerKey });
});

skipTurkishInput.addEventListener("change", () => {
  void savePatch({ skipTurkish: skipTurkishInput.checked });
});

mockModeInput.addEventListener("change", () => {
  void savePatch({ useMockProvider: mockModeInput.checked });
});

providerSelect.addEventListener("change", () => {
  const nextProvider = providerSelect.value as AIProviderKind;
  void savePatch({ provider: nextProvider });
});

apiKeyInput.addEventListener("change", () => {
  const val = apiKeyInput.value.trim();
  const patch: Partial<ReadSettings> =
    state.provider === "groq" ? { groqApiKey: val } : { geminiApiKey: val };
  if (val && state.useMockProvider) {
    patch.useMockProvider = false;
  }
  void savePatch(patch);
});

modelInput.addEventListener("change", () => {
  const val = modelInput.value.trim();
  const patch: Partial<ReadSettings> =
    state.provider === "groq"
      ? { groqModel: val || "llama-3.1-8b-instant" }
      : { geminiModel: val || "gemini-flash-lite-latest" };
  void savePatch(patch);
});

toggleKeyBtn.addEventListener("click", () => {
  const isPassword = apiKeyInput.type === "password";
  apiKeyInput.type = isPassword ? "text" : "password";
  toggleKeyBtn.textContent = isPassword ? "Gizle" : "Göster";
});

testBtn.addEventListener("click", async () => {
  testBtn.disabled = true;
  setFeedback("Bağlantı test ediliyor…", "neutral");
  const res = await sendMessage<{ ok: boolean; message: string }>({
    type: "TEST_CONNECTION",
    payload: state.useMockProvider
      ? undefined
      : {
          provider: state.provider,
          apiKey: apiKeyInput.value.trim(),
          model: modelInput.value.trim(),
        },
  });
  testBtn.disabled = false;
  if (!res.ok) {
    setFeedback(res.error, "err");
    return;
  }
  setFeedback(res.data.message, res.data.ok ? "ok" : "err");
});

clearCacheBtn.addEventListener("click", async () => {
  const res = await sendMessage<boolean>({ type: "CLEAR_CACHE" });
  if (res.ok) {
    setFeedback("Önbellek temizlendi.", "ok");
  } else {
    setFeedback(res.error, "err");
  }
});

void init();
