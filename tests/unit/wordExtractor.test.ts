import { describe, expect, it } from "vitest";
import {
  extractSentenceFromBlock,
  extractWordFromText,
  isIgnoredElement,
} from "../../src/content/extractor/wordExtractor";

describe("wordExtractor", () => {
  it("extracts English words accurately at any character offset inside the word", () => {
    const text = "Police charged him with fraud after the investigation.";
    const idx = text.indexOf("charged");
    expect(extractWordFromText(text, idx)).toEqual({
      word: "charged",
      start: idx,
      end: idx + "charged".length,
    });
    expect(extractWordFromText(text, idx + 4)?.word).toBe("charged");
    // Trailing edge of word also resolves cleanly
    expect(extractWordFromText(text, idx + "charged".length)?.word).toBe(
      "charged",
    );
  });

  it("extracts German and French words with diacritics and eszett", () => {
    const de = "Die Straße führt über neue Entwicklung.";
    const strIdx = de.indexOf("Straße");
    expect(extractWordFromText(de, strIdx + 3)?.word).toBe("Straße");

    const fr = "Le développement économique français progresse.";
    const devIdx = fr.indexOf("développement");
    expect(extractWordFromText(fr, devIdx + 2)?.word).toBe("développement");
    const frIdx = fr.indexOf("français");
    expect(extractWordFromText(fr, frIdx + 4)?.word).toBe("français");
  });

  it("returns null on pure whitespace or punctuation", () => {
    const text = "Hello,   world!";
    expect(extractWordFromText(text, 7)).toBeNull();
  });

  it("extracts the enclosing sentence and bounds very long text around the word", () => {
    const block =
      "First sentence ends here. Police charged him with fraud after the investigation. Third sentence starts here.";
    const start = block.indexOf("charged");
    const end = start + "charged".length;
    expect(extractSentenceFromBlock(block, start, end)).toBe(
      "Police charged him with fraud after the investigation.",
    );

    const longBlock =
      "alpha ".repeat(40) + "targetword " + "omega ".repeat(40);
    const tStart = longBlock.indexOf("targetword");
    const bounded = extractSentenceFromBlock(
      longBlock,
      tStart,
      tStart + "targetword".length,
      120,
    );
    expect(bounded.length).toBeLessThanOrEqual(120);
    expect(bounded).toContain("targetword");
  });

  it("ignores inputs, contenteditable, code and pre blocks, but allows normal article elements", () => {
    document.body.innerHTML = `
      <article>
        <p id="p1">Normal <strong>bold</strong> text</p>
        <pre><code id="c1">const x = 1;</code></pre>
        <input id="i1" value="hello" />
        <textarea id="t1">hello</textarea>
        <div id="e1" contenteditable="true"><span>editable</span></div>
      </article>
    `;

    expect(isIgnoredElement(document.querySelector("#p1 strong"))).toBe(false);
    expect(isIgnoredElement(document.querySelector("#c1"))).toBe(true);
    expect(isIgnoredElement(document.querySelector("#i1"))).toBe(true);
    expect(isIgnoredElement(document.querySelector("#t1"))).toBe(true);
    expect(isIgnoredElement(document.querySelector("#e1 span"))).toBe(true);
  });
});
