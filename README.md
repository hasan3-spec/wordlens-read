# WordLens Read

Web makaleleri, haberler, bloglar, Wikipedia ve teknik dokümantasyon okurken **`Alt + Hover`** (isteğe bağlı `Shift + Hover`) ile kelimelerin bulunduğu cümledeki bağlamsal Türkçe anlamını ve diğer popüler kullanım alanlarını gösteren **Manifest V3** tarayıcı eklentisi (Chrome, Edge, Brave, Firefox).

## Özellikler

- **Sıfır Rahatsızlık:** Normal gezintide tamamen pasiftir; yalnızca `Alt` (veya ayarlanan `Shift`) tuşuna basılı tutup bir kelimenin üstüne gelindiğinde açılır ve tuş bırakıldığı an kapanır.
- **Zero DOM Mutation:** Sayfadaki metinlere `<span>` eklemeden tarayıcının yerleşik `caretPositionFromPoint` / `caretRangeFromPoint` + `Intl.Segmenter` API'leriyle kelimeyi ve cümleyi okur; Shadow DOM üzerinde geçici vurgu ve sade metin anlam kartı gösterir.
- **Çok Dilli & Bağlamsal:** İngilizce, Almanca, Fransızca, İspanyolca, Japonca vb. dilleri otomatik algılar; Türkçe metinleri ve `<code>`/`<pre>`/`<input>` alanlarını atlar.
- **Çift Ücretsiz AI Sağlayıcı + Önbellek:**
  - **Groq** (`llama-3.1-8b-instant`)
  - **Gemini** (`gemini-flash-lite-latest`, `thinkingLevel: "MINIMAL"` + otomatik `ListModels` yedekleme)
  - **Demo Modu** (API anahtarı olmadan yerel çok dilli sözlükle anında test)
  - `IndexedDB` kalıcı önbellek ve eşzamanlı istek tekilleştirme.

## Geliştirme ve Doğrulama

```bash
npm install
npm run verify
```

`npm run verify` sırasıyla TypeScript tip kontrolü (`typecheck`), Vitest birim testleri (`test`), Chrome & Firefox MV3 paket derlemesi (`build`) ve Playwright E2E testlerini (`test:e2e`) çalıştırır.

## Tarayıcıya Yükleme

- **Chrome / Edge / Brave:** `chrome://extensions` → **Geliştirici Modu** → **Paketlenmemiş öğe yükle** → `dist/chrome` klasörünü seçin.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Geçici Eklenti Yükle** → `dist/firefox/manifest.json` dosyasını seçin.
