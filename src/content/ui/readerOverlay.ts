import type {
  ReadSettings,
  ReadWordLookupRequest,
  ReadWordLookupResponse,
} from "../../shared/types";
import {
  isLikelyTurkishText,
  isSkippableToken,
} from "../extractor/languageGuard";
import {
  extractWordAtPoint,
  type ExtractedWord,
} from "../extractor/wordExtractor";

export interface OverlayOptions {
  settings: ReadSettings;
  lookupWord: (req: ReadWordLookupRequest) => Promise<ReadWordLookupResponse>;
  debounceMs?: number;
}

const HOST_TAG = "wordlens-read-host";

const OVERLAY_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
}

.wl-highlight {
  position: fixed;
  pointer-events: none;
  border-radius: 4px;
  background: rgba(20, 184, 166, 0.22);
  outline: 1.5px solid rgba(45, 212, 191, 0.65);
  box-sizing: border-box;
  display: none;
}

.wl-highlight.visible {
  display: block;
}

.wl-card {
  position: fixed;
  pointer-events: none;
  width: max-content;
  min-width: 248px;
  max-width: 348px;
  background: #0f172a;
  color: #f8fafc;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 12px;
  padding: 12px 14px;
  box-shadow: 0 18px 40px -10px rgba(2, 6, 23, 0.6), 0 4px 12px rgba(2, 6, 23, 0.35);
  box-sizing: border-box;
  font-size: 13px;
  line-height: 1.45;
  display: none;
  -webkit-font-smoothing: antialiased;
}

.wl-card.visible {
  display: block;
}

.wl-header {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.wl-word {
  font-size: 15px;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: -0.01em;
}

.wl-lemma {
  font-size: 12px;
  color: #94a3b8;
}

.wl-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.wl-badge {
  display: inline-block;
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 5px;
  letter-spacing: 0.02em;
}

.wl-badge-lang {
  background: rgba(20, 184, 166, 0.18);
  color: #5eead4;
  text-transform: uppercase;
}

.wl-badge-pos {
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.wl-badge-level {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
}

.wl-section-label {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #64748b;
  margin-bottom: 3px;
}

.wl-meaning {
  font-size: 14.5px;
  font-weight: 600;
  color: #f1f5f9;
  line-height: 1.4;
}

.wl-note {
  margin-top: 4px;
  font-size: 12px;
  color: #94a3b8;
  font-style: italic;
}

.wl-divider {
  height: 1px;
  background: rgba(148, 163, 184, 0.16);
  margin: 10px 0 8px;
}

.wl-others {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wl-other-item {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12.5px;
  color: #cbd5e1;
}

.wl-domain {
  color: #5eead4;
  font-weight: 600;
  white-space: nowrap;
}

.wl-loading {
  color: #94a3b8;
  font-size: 12.5px;
}

.wl-error {
  color: #fca5a5;
  font-size: 12.5px;
}
`;

export class ReaderOverlayController {
  private settings: ReadSettings;
  private readonly lookupWord: OverlayOptions["lookupWord"];
  private readonly debounceMs: number;

  private hostEl: HTMLElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private highlightEl: HTMLDivElement | null = null;
  private cardEl: HTMLDivElement | null = null;

  private isTriggerHeld = false;
  private lookedUpDuringHold = false;
  private lastPointerX: number | null = null;
  private lastPointerY: number | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeLookupSeq = 0;
  private activeWordKey: string | null = null;
  private destroyed = false;

  constructor(options: OverlayOptions) {
    this.settings = { ...options.settings };
    this.lookupWord = options.lookupWord;
    this.debounceMs = options.debounceMs ?? 60;

    window.addEventListener("keydown", this.onKeyDown, true);
    window.addEventListener("keyup", this.onKeyUp, true);
    window.addEventListener("mousemove", this.onMouseMove, { passive: true });
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("scroll", this.onScroll, {
      passive: true,
      capture: true,
    });
  }

  updateSettings(next: ReadSettings): void {
    this.settings = { ...next };
    if (!this.settings.enabled) {
      this.hideAndReset();
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.hideAndReset();
    window.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("keyup", this.onKeyUp, true);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("scroll", this.onScroll, true);
    this.hostEl?.remove();
    this.hostEl = null;
    this.shadowRoot = null;
    this.highlightEl = null;
    this.cardEl = null;
  }

  private ensureMounted(): void {
    if (this.hostEl && this.shadowRoot && this.highlightEl && this.cardEl) {
      return;
    }

    const host = document.createElement(HOST_TAG);
    host.setAttribute("data-wordlens-read", "true");
    const shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = OVERLAY_STYLES;

    const highlight = document.createElement("div");
    highlight.className = "wl-highlight";

    const card = document.createElement("div");
    card.className = "wl-card";
    card.setAttribute("role", "tooltip");

    shadow.append(style, highlight, card);
    (document.documentElement || document.body).appendChild(host);

    this.hostEl = host;
    this.shadowRoot = shadow;
    this.highlightEl = highlight;
    this.cardEl = card;
  }

  private matchesTriggerKey(e: KeyboardEvent): boolean {
    if (this.settings.triggerKey === "Shift") {
      return e.key === "Shift";
    }
    return e.key === "Alt" || e.key === "AltGraph";
  }

  private isTriggerModifierPressed(e: MouseEvent): boolean {
    return this.settings.triggerKey === "Shift" ? e.shiftKey : e.altKey;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.destroyed || !this.settings.enabled) return;

    if (e.key === "Escape") {
      this.hideAndReset();
      return;
    }

    if (!this.matchesTriggerKey(e)) return;
    if (this.isTriggerHeld) return;

    this.isTriggerHeld = true;
    this.lookedUpDuringHold = false;

    // Immediately evaluate if pointer is already resting over a word
    if (this.lastPointerX !== null && this.lastPointerY !== null) {
      this.scheduleScan(this.lastPointerX, this.lastPointerY);
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (this.destroyed) return;
    if (!this.matchesTriggerKey(e)) return;

    // Prevent Firefox/Windows browser menu bar focus if a lookup happened on this Alt press
    if (this.settings.triggerKey === "Alt" && this.lookedUpDuringHold) {
      e.preventDefault();
    }

    this.hideAndReset();
  };

  private readonly onWindowBlur = (): void => {
    this.hideAndReset();
  };

  private readonly onScroll = (): void => {
    if (this.activeWordKey !== null || this.cardEl?.classList.contains("visible")) {
      this.clearVisualsOnly();
    }
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.destroyed || !this.settings.enabled) return;

    if (!this.isTriggerHeld && !this.isTriggerModifierPressed(e)) {
      return;
    }

    // Sync held state if modifier was pressed before window focus
    if (!this.isTriggerHeld && this.isTriggerModifierPressed(e)) {
      this.isTriggerHeld = true;
      this.lookedUpDuringHold = false;
    }

    this.scheduleScan(e.clientX, e.clientY);
  };

  private scheduleScan(x: number, y: number): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (!this.isTriggerHeld || !this.settings.enabled || this.destroyed) {
        return;
      }
      this.scanAtPoint(x, y);
    }, this.debounceMs);
  }

  private scanAtPoint(x: number, y: number): void {
    const extracted = extractWordAtPoint(document, x, y);
    if (!extracted) {
      this.clearVisualsOnly();
      return;
    }

    if (isSkippableToken(extracted.word)) {
      this.clearVisualsOnly();
      return;
    }

    if (
      this.settings.skipTurkish &&
      isLikelyTurkishText(extracted.word, extracted.sentence)
    ) {
      this.clearVisualsOnly();
      return;
    }

    const wordKey = `${extracted.word.toLowerCase()}@${extracted.startOffset}:${extracted.endOffset}:${extracted.sentence}`;
    if (wordKey === this.activeWordKey) {
      return;
    }

    this.activeWordKey = wordKey;
    this.lookedUpDuringHold = true;
    const seq = ++this.activeLookupSeq;

    this.showHighlight(extracted.rect);
    this.renderLoading(extracted);

    void this.lookupWord({
      word: extracted.word,
      sentence: extracted.sentence,
    }).then(
      (result) => {
        if (
          this.destroyed ||
          !this.isTriggerHeld ||
          seq !== this.activeLookupSeq
        ) {
          return;
        }
        this.renderResult(extracted, result);
      },
      (err) => {
        if (
          this.destroyed ||
          !this.isTriggerHeld ||
          seq !== this.activeLookupSeq
        ) {
          return;
        }
        const message =
          err instanceof Error ? err.message : "Çeviri alınamadı.";
        this.renderError(extracted, message);
      },
    );
  }

  private showHighlight(rect: DOMRect): void {
    this.ensureMounted();
    if (!this.highlightEl) return;
    this.highlightEl.style.left = `${rect.left - 2}px`;
    this.highlightEl.style.top = `${rect.top - 1}px`;
    this.highlightEl.style.width = `${rect.width + 4}px`;
    this.highlightEl.style.height = `${rect.height + 2}px`;
    this.highlightEl.classList.add("visible");
  }

  private positionCard(rect: DOMRect): void {
    if (!this.cardEl) return;
    this.cardEl.classList.add("visible");

    const margin = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardRect = this.cardEl.getBoundingClientRect();

    let left = rect.left;
    if (left + cardRect.width > vw - margin) {
      left = vw - cardRect.width - margin;
    }
    if (left < margin) {
      left = margin;
    }

    let top = rect.bottom + margin;
    if (top + cardRect.height > vh - margin) {
      const aboveTop = rect.top - cardRect.height - margin;
      if (aboveTop >= margin) {
        top = aboveTop;
      } else {
        top = Math.max(margin, vh - cardRect.height - margin);
      }
    }

    this.cardEl.style.left = `${Math.round(left)}px`;
    this.cardEl.style.top = `${Math.round(top)}px`;
  }

  private renderLoading(extracted: ExtractedWord): void {
    this.ensureMounted();
    if (!this.cardEl) return;
    this.cardEl.replaceChildren();

    const header = document.createElement("div");
    header.className = "wl-header";
    const wordEl = document.createElement("span");
    wordEl.className = "wl-word";
    wordEl.textContent = extracted.word;
    header.appendChild(wordEl);

    const loading = document.createElement("div");
    loading.className = "wl-loading";
    loading.textContent = "Anlam aranıyor…";

    this.cardEl.append(header, loading);
    this.positionCard(extracted.rect);
  }

  private renderResult(
    extracted: ExtractedWord,
    res: ReadWordLookupResponse,
  ): void {
    this.ensureMounted();
    if (!this.cardEl) return;
    this.cardEl.replaceChildren();

    const header = document.createElement("div");
    header.className = "wl-header";

    const wordEl = document.createElement("span");
    wordEl.className = "wl-word";
    wordEl.textContent = res.word;
    header.appendChild(wordEl);

    if (res.lemma) {
      const lemmaEl = document.createElement("span");
      lemmaEl.className = "wl-lemma";
      lemmaEl.textContent = `(kök: ${res.lemma})`;
      header.appendChild(lemmaEl);
    }

    const badges = document.createElement("div");
    badges.className = "wl-badges";

    const langBadge = document.createElement("span");
    langBadge.className = "wl-badge wl-badge-lang";
    langBadge.textContent = res.detectedLang.toUpperCase();
    badges.appendChild(langBadge);

    const posBadge = document.createElement("span");
    posBadge.className = "wl-badge wl-badge-pos";
    posBadge.textContent = res.partOfSpeech;
    badges.appendChild(posBadge);

    if (res.level) {
      const levelBadge = document.createElement("span");
      levelBadge.className = "wl-badge wl-badge-level";
      levelBadge.textContent = res.level;
      badges.appendChild(levelBadge);
    }

    header.appendChild(badges);
    this.cardEl.appendChild(header);

    const ctxLabel = document.createElement("div");
    ctxLabel.className = "wl-section-label";
    ctxLabel.textContent = "Bu cümlede";

    const meaningEl = document.createElement("div");
    meaningEl.className = "wl-meaning";
    meaningEl.textContent = res.contextualMeaningTr;

    this.cardEl.append(ctxLabel, meaningEl);

    if (res.contextUsageNote) {
      const noteEl = document.createElement("div");
      noteEl.className = "wl-note";
      noteEl.textContent = res.contextUsageNote;
      this.cardEl.appendChild(noteEl);
    }

    if (res.otherMeanings.length > 0) {
      const divider = document.createElement("div");
      divider.className = "wl-divider";

      const othersLabel = document.createElement("div");
      othersLabel.className = "wl-section-label";
      othersLabel.textContent = "Diğer popüler anlamları";

      const list = document.createElement("ul");
      list.className = "wl-others";

      for (const item of res.otherMeanings) {
        const li = document.createElement("li");
        li.className = "wl-other-item";

        const domainSpan = document.createElement("span");
        domainSpan.className = "wl-domain";
        domainSpan.textContent = `${item.domain}:`;

        const textSpan = document.createElement("span");
        textSpan.textContent = item.meaningTr;

        li.append(domainSpan, textSpan);
        list.appendChild(li);
      }

      this.cardEl.append(divider, othersLabel, list);
    }

    this.positionCard(extracted.rect);
  }

  private renderError(extracted: ExtractedWord, message: string): void {
    this.ensureMounted();
    if (!this.cardEl) return;
    this.cardEl.replaceChildren();

    const header = document.createElement("div");
    header.className = "wl-header";
    const wordEl = document.createElement("span");
    wordEl.className = "wl-word";
    wordEl.textContent = extracted.word;
    header.appendChild(wordEl);

    const errorEl = document.createElement("div");
    errorEl.className = "wl-error";
    errorEl.textContent = message;

    this.cardEl.append(header, errorEl);
    this.positionCard(extracted.rect);
  }

  private clearVisualsOnly(): void {
    this.activeLookupSeq++;
    this.activeWordKey = null;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.highlightEl?.classList.remove("visible");
    this.cardEl?.classList.remove("visible");
  }

  private hideAndReset(): void {
    this.isTriggerHeld = false;
    this.lookedUpDuringHold = false;
    this.clearVisualsOnly();
  }
}
