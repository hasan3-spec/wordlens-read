import { DEFAULT_SETTINGS } from "../shared/storage";
import type {
  ReadSettings,
  ReadWordLookupRequest,
  ReadWordLookupResponse,
  RuntimeMessage,
  RuntimeResponse,
} from "../shared/types";
import { ReaderOverlayController } from "./ui/readerOverlay";

function sendRuntimeMessage<T>(
  message: RuntimeMessage,
): Promise<RuntimeResponse<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response: RuntimeResponse<T>) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error:
            chrome.runtime.lastError.message ??
            "Eklenti arka plan servisine ulaşılamadı.",
        });
        return;
      }
      resolve(
        response ?? {
          ok: false,
          error: "Arka plan servisinden yanıt alınamadı.",
        },
      );
    });
  });
}

async function init(): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return;
  }

  const res = await sendRuntimeMessage<ReadSettings>({ type: "GET_SETTINGS" });
  const initialSettings = res.ok ? res.data : { ...DEFAULT_SETTINGS };

  const controller = new ReaderOverlayController({
    settings: initialSettings,
    lookupWord: async (
      payload: ReadWordLookupRequest,
    ): Promise<ReadWordLookupResponse> => {
      const lookupRes = await sendRuntimeMessage<ReadWordLookupResponse>({
        type: "LOOKUP_WORD",
        payload,
      });
      if (!lookupRes.ok) {
        throw new Error(lookupRes.error);
      }
      return lookupRes.data;
    },
  });

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      const entry = changes.wordlens_read_settings_v1;
      if (entry?.newValue) {
        controller.updateSettings({
          ...DEFAULT_SETTINGS,
          ...(entry.newValue as Partial<ReadSettings>),
        });
      }
    });
  }
}

void init();
