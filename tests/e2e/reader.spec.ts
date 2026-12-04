import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtureUrl =
  "file://" + path.resolve(__dirname, "../fixtures/article.html");

async function getWordCenter(
  page: Page,
  selector: string,
  targetWord: string,
): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ sel, word }) => {
      const el = document.querySelector(sel);
      if (!el || !el.firstChild) {
        throw new Error(`Element not found: ${sel}`);
      }
      const textNode = el.firstChild as Text;
      const idx = textNode.data.indexOf(word);
      if (idx === -1) {
        throw new Error(`Word "${word}" not found in ${sel}`);
      }
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + word.length);
      const rect = range.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    },
    { sel: selector, word: targetWord },
  );
}

test.describe("WordLens Read E2E", () => {
  test("Alt+Hover shows contextual & domain meanings with zero DOM mutation, skips Turkish/code, and closes immediately on Alt release", async ({
    page,
  }) => {
    await page.goto(fixtureUrl);

    const enArticleHtmlBefore = await page
      .locator("#en-article")
      .evaluate((el) => el.innerHTML);

    // 1. Hovering WITHOUT Alt must not open any card or trigger any lookup
    const chargedPos = await getWordCenter(page, "#en-article", "charged");
    await page.mouse.move(chargedPos.x, chargedPos.y);
    await page.waitForTimeout(120);

    const hostCountBeforeAlt = await page
      .locator("wordlens-read-host")
      .count();
    expect(hostCountBeforeAlt).toBe(0);
    const lookupsBeforeAlt = await page.evaluate(
      () => window.__WORDLENS_READ_HARNESS__?.getLookupCount() ?? -1,
    );
    expect(lookupsBeforeAlt).toBe(0);

    // 2. Holding Alt + hovering "charged" opens the card with contextual + other meanings
    await page.keyboard.down("Alt");
    await page.mouse.move(chargedPos.x + 1, chargedPos.y);

    const card = page.locator("wordlens-read-host .wl-card");
    const highlight = page.locator("wordlens-read-host .wl-highlight");
    await expect(card).toBeVisible();
    await expect(highlight).toBeVisible();
    await expect(card).toContainText("suçlamak, itham etmek");
    await expect(card).toContainText("(kök: charge)");
    await expect(card).toContainText("EN");
    await expect(card).toContainText("Teknoloji:");
    await expect(card).toContainText("şarj etmek");
    await expect(card).toContainText("Finans:");

    // Verify no icon/button controls exist inside the plain-text card
    await expect(card.locator("button")).toHaveCount(0);

    // Strictly verify ZERO DOM mutation on the article paragraph
    const enArticleHtmlAfter = await page
      .locator("#en-article")
      .evaluate((el) => el.innerHTML);
    expect(enArticleHtmlAfter).toBe(enArticleHtmlBefore);
    await expect(page.locator("#en-article span")).toHaveCount(0);

    // 3. Releasing Alt immediately closes card and highlight
    await page.keyboard.up("Alt");
    await expect(card).toBeHidden();
    await expect(highlight).toBeHidden();

    // 4. German word shows DE badge & contextual meaning
    const dePos = await getWordCenter(page, "#de-article", "Entwicklung");
    await page.keyboard.down("Alt");
    await page.mouse.move(dePos.x, dePos.y);
    await expect(card).toBeVisible();
    await expect(card).toContainText("DE");
    await expect(card).toContainText("gelişim, geliştirme");

    const lookupsAfterDe = await page.evaluate(
      () => window.__WORDLENS_READ_HARNESS__?.getLookupCount() ?? -1,
    );

    // 5. Turkish paragraph must NOT trigger any API lookup or card
    const trPos = await getWordCenter(page, "#tr-article", "sonuçları");
    await page.mouse.move(trPos.x, trPos.y);
    await page.waitForTimeout(120);
    await expect(card).toBeHidden();

    const lookupsAfterTr = await page.evaluate(
      () => window.__WORDLENS_READ_HARNESS__?.getLookupCount() ?? -1,
    );
    expect(lookupsAfterTr).toBe(lookupsAfterDe);

    // 6. Code block must NOT trigger any API lookup or card
    const codePos = await getWordCenter(page, "#code-block", "charged");
    await page.mouse.move(codePos.x, codePos.y);
    await page.waitForTimeout(120);
    await expect(card).toBeHidden();

    const lookupsAfterCode = await page.evaluate(
      () => window.__WORDLENS_READ_HARNESS__?.getLookupCount() ?? -1,
    );
    expect(lookupsAfterCode).toBe(lookupsAfterDe);

    await page.keyboard.up("Alt");
  });
});
