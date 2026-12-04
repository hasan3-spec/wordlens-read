import { describe, expect, it } from "vitest";
import {
  isLikelyTurkishText,
  isSkippableToken,
} from "../../src/content/extractor/languageGuard";

describe("languageGuard", () => {
  it("skips punctuation, numbers, single Latin letters and URLs, but keeps CJK", () => {
    expect(isSkippableToken("")).toBe(true);
    expect(isSkippableToken("12345")).toBe(true);
    expect(isSkippableToken("...")).toBe(true);
    expect(isSkippableToken("a")).toBe(true);
    expect(isSkippableToken("https://example.com")).toBe(true);
    expect(isSkippableToken("user@example.com")).toBe(true);
    expect(isSkippableToken("0xdeadbeef")).toBe(true);

    expect(isSkippableToken("charged")).toBe(false);
    expect(isSkippableToken("Straße")).toBe(false);
    expect(isSkippableToken("木")).toBe(false);
  });

  it("detects Turkish words and sentences reliably", () => {
    expect(
      isLikelyTurkishText(
        "sonuçları",
        "Yeni araştırma sonuçları bugün kamuoyuyla paylaşıldı.",
      ),
    ).toBe(true);

    expect(
      isLikelyTurkishText(
        "haber",
        "Bu yeni haber ile birlikte süreç daha hızlı devam ediyor.",
      ),
    ).toBe(true);
  });

  it("does not misclassify English, German or French (even with ü/ö/ç) as Turkish", () => {
    expect(
      isLikelyTurkishText(
        "charged",
        "Police charged him with fraud after the investigation.",
      ),
    ).toBe(false);

    expect(
      isLikelyTurkishText(
        "übernehmen",
        "Die Unternehmen übernehmen neue Verantwortung für die Zukunft.",
      ),
    ).toBe(false);

    expect(
      isLikelyTurkishText(
        "français",
        "Le gouvernement français propose une nouvelle réforme pour cette économie.",
      ),
    ).toBe(false);
  });
});
