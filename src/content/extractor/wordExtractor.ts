export interface ExtractedWordSpan {
  word: string;
  start: number;
  end: number;
}

export interface ExtractedWord {
  word: string;
  sentence: string;
  rect: DOMRect;
  textNode: Text;
  startOffset: number;
  endOffset: number;
}

const IGNORED_SELECTOR = [
  "input",
  "textarea",
  "select",
  "option",
  "[contenteditable='']",
  "[contenteditable='true']",
  "[contenteditable='plaintext-only']",
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
  "noscript",
].join(", ");

const BLOCK_TAGS = new Set([
  "P",
  "LI",
  "DIV",
  "ARTICLE",
  "SECTION",
  "BLOCKQUOTE",
  "TD",
  "TH",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "FIGCAPTION",
  "DD",
  "DT",
  "SUMMARY",
  "MAIN",
  "HEADER",
  "FOOTER",
  "BODY",
]);

const SENTENCE_TERMINATORS = new Set([".", "!", "?", "。", "！", "？", "\n"]);

let wordSegmenter: Intl.Segmenter | null | undefined;

function getWordSegmenter(): Intl.Segmenter | null {
  if (wordSegmenter !== undefined) return wordSegmenter;
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    wordSegmenter = new Intl.Segmenter("und", { granularity: "word" });
  } else {
    wordSegmenter = null;
  }
  return wordSegmenter;
}

export function isIgnoredElement(el: Element | null): boolean {
  if (!el) return true;
  return Boolean(el.closest(IGNORED_SELECTOR));
}

/**
 * Extracts the word covering `offset` in `text` using `Intl.Segmenter`
 * (supports Latin/European diacritics as well as space-less scripts like Japanese/Chinese).
 */
export function extractWordFromText(
  text: string,
  offset: number,
): ExtractedWordSpan | null {
  if (!text || offset < 0 || offset > text.length) return null;

  const probeOffsets = offset === text.length ? [offset - 1] : [offset, offset - 1];
  const segmenter = getWordSegmenter();

  if (segmenter) {
    const segments = Array.from(segmenter.segment(text));
    for (const probe of probeOffsets) {
      if (probe < 0 || probe >= text.length) continue;
      for (const seg of segments) {
        const start = seg.index;
        const end = start + seg.segment.length;
        if (probe >= start && probe < end) {
          if (seg.isWordLike) {
            return { word: seg.segment, start, end };
          }
          break;
        }
      }
    }
    return null;
  }

  // Regex fallback if Intl.Segmenter is unavailable
  const regex = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (offset >= start && offset <= end) {
      return { word: match[0], start, end };
    }
  }
  return null;
}

/**
 * Extracts the sentence containing `[wordStart, wordEnd)` from a block of text,
 * bounded to at most `maxLen` characters centered around the target word if very long.
 */
export function extractSentenceFromBlock(
  blockText: string,
  wordStart: number,
  wordEnd: number,
  maxLen = 280,
): string {
  if (!blockText) return "";
  const safeStart = Math.max(0, Math.min(wordStart, blockText.length));
  const safeEnd = Math.max(safeStart, Math.min(wordEnd, blockText.length));

  let sentStart = 0;
  for (let i = safeStart - 1; i >= 0; i--) {
    const ch = blockText[i];
    if (SENTENCE_TERMINATORS.has(ch)) {
      sentStart = i + 1;
      break;
    }
  }

  let sentEnd = blockText.length;
  for (let i = safeEnd; i < blockText.length; i++) {
    const ch = blockText[i];
    if (SENTENCE_TERMINATORS.has(ch)) {
      sentEnd = ch === "\n" ? i : i + 1;
      break;
    }
  }

  let slice = blockText.slice(sentStart, sentEnd);
  if (slice.length > maxLen) {
    const relWordMid = Math.floor((safeStart + safeEnd) / 2) - sentStart;
    let winStart = Math.max(0, relWordMid - Math.floor(maxLen / 2));
    let winEnd = Math.min(slice.length, winStart + maxLen);
    if (winEnd - winStart < maxLen) {
      winStart = Math.max(0, winEnd - maxLen);
    }

    // Snap window to whitespace boundaries where possible
    if (winStart > 0) {
      const nextSpace = slice.indexOf(" ", winStart);
      if (nextSpace !== -1 && nextSpace < relWordMid) {
        winStart = nextSpace + 1;
      }
    }
    if (winEnd < slice.length) {
      const prevSpace = slice.lastIndexOf(" ", winEnd);
      if (prevSpace > relWordMid) {
        winEnd = prevSpace;
      }
    }
    slice = slice.slice(winStart, winEnd);
  }

  return slice.replace(/\s+/g, " ").trim();
}

function getBlockContainer(node: Node): HTMLElement | null {
  let curr: Node | null = node.parentElement;
  while (curr && curr instanceof HTMLElement) {
    if (BLOCK_TAGS.has(curr.tagName)) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return node.ownerDocument?.body ?? null;
}

function extractSentenceAroundTextNode(
  textNode: Text,
  startOffset: number,
  endOffset: number,
): string {
  const container = getBlockContainer(textNode);
  if (!container) {
    return extractSentenceFromBlock(textNode.data, startOffset, endOffset);
  }

  const walker = container.ownerDocument.createTreeWalker(
    container,
    NodeFilter.SHOW_TEXT,
  );
  let fullText = "";
  let targetGlobalStart = -1;
  let targetGlobalEnd = -1;

  let current: Node | null = walker.nextNode();
  while (current) {
    const t = current as Text;
    if (t === textNode) {
      targetGlobalStart = fullText.length + startOffset;
      targetGlobalEnd = fullText.length + endOffset;
    }
    fullText += t.data;
    current = walker.nextNode();
  }

  if (targetGlobalStart === -1) {
    return extractSentenceFromBlock(textNode.data, startOffset, endOffset);
  }

  return extractSentenceFromBlock(fullText, targetGlobalStart, targetGlobalEnd);
}

interface CaretPoint {
  node: Node;
  offset: number;
}

type CaretPositionCapableDocument = Document & {
  caretPositionFromPoint?: (
    x: number,
    y: number,
  ) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function getCaretAtPoint(doc: Document, x: number, y: number): CaretPoint | null {
  const d = doc as CaretPositionCapableDocument;
  if (typeof d.caretPositionFromPoint === "function") {
    const pos = d.caretPositionFromPoint(x, y);
    if (pos?.offsetNode) {
      return { node: pos.offsetNode, offset: pos.offset };
    }
  }
  if (typeof d.caretRangeFromPoint === "function") {
    const range = d.caretRangeFromPoint(x, y);
    if (range?.startContainer) {
      return { node: range.startContainer, offset: range.startOffset };
    }
  }
  return null;
}

function pointNearRect(rect: DOMRect, x: number, y: number, pad = 4): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  return (
    x >= rect.left - pad &&
    x <= rect.right + pad &&
    y >= rect.top - pad &&
    y <= rect.bottom + pad
  );
}

/**
 * Zero-DOM-mutation word & sentence extractor at viewport coordinates (x, y).
 */
export function extractWordAtPoint(
  doc: Document,
  x: number,
  y: number,
): ExtractedWord | null {
  const caret = getCaretAtPoint(doc, x, y);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE) {
    return null;
  }

  const textNode = caret.node as Text;
  if (isIgnoredElement(textNode.parentElement)) {
    return null;
  }

  const span = extractWordFromText(textNode.data, caret.offset);
  if (!span) return null;

  const range = doc.createRange();
  range.setStart(textNode, span.start);
  range.setEnd(textNode, span.end);

  const clientRects = Array.from(range.getClientRects());
  const matchingRect =
    clientRects.find((r) => pointNearRect(r, x, y)) ?? null;

  if (!matchingRect) {
    const bounding = range.getBoundingClientRect();
    if (!pointNearRect(bounding, x, y)) {
      return null;
    }
  }

  const rect = matchingRect ?? range.getBoundingClientRect();
  const sentence = extractSentenceAroundTextNode(textNode, span.start, span.end);

  return {
    word: span.word,
    sentence: sentence || span.word,
    rect,
    textNode,
    startOffset: span.start,
    endOffset: span.end,
  };
}
