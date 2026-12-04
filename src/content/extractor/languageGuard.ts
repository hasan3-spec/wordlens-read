const UNIQUELY_TURKISH_CHARS = /[ğĞşŞıİ]/g;

const TURKISH_STOPWORDS = new Set([
  "ve",
  "bir",
  "bu",
  "için",
  "ile",
  "olan",
  "olarak",
  "daha",
  "gibi",
  "ancak",
  "fakat",
  "ama",
  "değil",
  "kadar",
  "sonra",
  "önce",
  "çok",
  "her",
  "tüm",
  "yeni",
  "büyük",
  "tarafından",
  "üzerinde",
  "hakkında",
  "yapılan",
  "edilen",
  "olduğu",
  "bulunan",
  "olanlar",
  "diye",
  "ise",
  "veya",
  "ya",
  "hem",
  "çünkü",
  "üzere",
  "göre",
  "karşı",
  "şimdi",
  "nasıl",
  "neden",
  "burada",
  "şekilde",
  "devam",
]);

const NON_TURKISH_STOPWORDS = new Set([
  // English
  "the",
  "and",
  "with",
  "that",
  "this",
  "from",
  "have",
  "were",
  "after",
  "their",
  // German
  "der",
  "die",
  "das",
  "und",
  "ist",
  "nicht",
  "mit",
  "für",
  "über",
  "werden",
  "eine",
  "einem",
  "einen",
  // French
  "les",
  "des",
  "une",
  "pour",
  "avec",
  "dans",
  "mais",
  "plus",
  "sont",
  "cette",
  // Spanish
  "los",
  "las",
  "una",
  "para",
  "como",
  "pero",
  "sobre",
]);

const CJK_OR_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const HAS_LETTER = /\p{L}/u;
const PURE_HEX_OR_CODE = /^(0x[0-9a-f]+|[0-9a-f]{8,})$/i;

/**
 * Returns true for non-lexical tokens (numbers, punctuation, single Latin letters, URLs/hex).
 */
export function isSkippableToken(rawWord: string): boolean {
  const word = rawWord.trim();
  if (!word) return true;
  if (!HAS_LETTER.test(word)) return true;
  if (PURE_HEX_OR_CODE.test(word)) return true;

  // Allow 1-character CJK/Kana/Hangul words, skip 1-character alphabetic tokens (e.g. "a", "x")
  if (word.length < 2 && !CJK_OR_KANA.test(word)) {
    return true;
  }

  // Skip URLs or emails
  if (/^(https?:|www\.|mailto:)/i.test(word) || word.includes("@")) {
    return true;
  }

  return false;
}

/**
 * Lightweight heuristic to detect Turkish words/sentences so Alt+Hover on Turkish
 * articles does not waste API calls, while avoiding false positives on German/French.
 */
export function isLikelyTurkishText(word: string, sentence: string): boolean {
  const cleanWord = word.trim();
  const cleanSentence = sentence.trim();
  if (!cleanWord) return false;

  // Uniquely Turkish characters (ğ, ş, ı, İ) in the target word itself
  if (/[ğĞşŞıİ]/.test(cleanWord)) {
    return true;
  }

  const tokens = cleanSentence
    .toLocaleLowerCase("tr-TR")
    .split(/[^\p{L}]+/u)
    .filter(Boolean);

  let trStopCount = 0;
  let nonTrStopCount = 0;
  for (const token of tokens) {
    if (TURKISH_STOPWORDS.has(token)) trStopCount++;
    if (NON_TURKISH_STOPWORDS.has(token)) nonTrStopCount++;
  }

  const uniqueTrCharMatches = cleanSentence.match(UNIQUELY_TURKISH_CHARS)?.length ?? 0;

  // Uniquely Turkish chars in the sentence (e.g. "ş", "ğ", "ı", "İ")
  if (uniqueTrCharMatches >= 2 && nonTrStopCount <= 1) {
    return true;
  }
  if (uniqueTrCharMatches >= 1 && trStopCount >= 1 && nonTrStopCount === 0) {
    return true;
  }

  // Pure stopword signal when no uniquely Turkish characters appear in the sentence
  if (trStopCount >= 2 && trStopCount > nonTrStopCount * 2) {
    return true;
  }

  return false;
}
