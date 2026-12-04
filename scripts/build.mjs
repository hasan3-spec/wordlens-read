import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcDir = path.join(rootDir, "src");
const distDir = path.join(rootDir, "dist");

const targetArg = process.argv[2];
const targets = targetArg ? [targetArg] : ["chrome", "firefox"];

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function buildTarget(target) {
  const outDir = path.join(distDir, target);
  ensureCleanDir(outDir);

  const commonOptions = {
    bundle: true,
    minify: false,
    sourcemap: true,
    target: ["chrome114", "firefox115"],
    define: {
      __EXT_TARGET__: JSON.stringify(target),
    },
  };

  await Promise.all([
    build({
      ...commonOptions,
      entryPoints: [path.join(srcDir, "content/index.ts")],
      outfile: path.join(outDir, "content.js"),
      format: "iife",
    }),
    build({
      ...commonOptions,
      entryPoints: [path.join(srcDir, "background/index.ts")],
      outfile: path.join(outDir, "background.js"),
      format: target === "firefox" ? "iife" : "esm",
    }),
    build({
      ...commonOptions,
      entryPoints: [path.join(srcDir, "popup/popup.ts")],
      outfile: path.join(outDir, "popup.js"),
      format: "iife",
    }),
  ]);

  fs.copyFileSync(path.join(srcDir, "popup/popup.html"), path.join(outDir, "popup.html"));
  fs.copyFileSync(path.join(srcDir, "popup/popup.css"), path.join(outDir, "popup.css"));

  const iconsSrc = path.join(srcDir, "assets/icons");
  if (fs.existsSync(iconsSrc)) {
    copyDir(iconsSrc, path.join(outDir, "icons"));
  }

  const manifest = JSON.parse(
    fs.readFileSync(path.join(srcDir, "manifest.json"), "utf-8"),
  );

  if (target === "firefox") {
    manifest.background = {
      scripts: ["background.js"],
    };
    manifest.browser_specific_settings = {
      gecko: {
        id: "wordlens-read@hasanumut.dev",
        strict_min_version: "115.0",
      },
    };
  }

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf-8",
  );

  console.log(`[WordLens Read] Built ${target} extension -> ${outDir}`);
}

async function buildTestHarness() {
  const harnessDir = path.join(distDir, "harness");
  ensureCleanDir(harnessDir);
  await build({
    entryPoints: [path.join(srcDir, "content/harness.ts")],
    outfile: path.join(harnessDir, "harness.js"),
    bundle: true,
    format: "iife",
    sourcemap: true,
    target: ["chrome114", "firefox115"],
  });
  console.log(`[WordLens Read] Built E2E harness -> ${harnessDir}`);
}

async function main() {
  for (const target of targets) {
    await buildTarget(target);
  }
  await buildTestHarness();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
