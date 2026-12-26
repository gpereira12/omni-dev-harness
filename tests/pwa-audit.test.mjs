import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PWA_AUDIT = path.join(ROOT_DIR, "validators/pwa-audit.mjs");

test("pwa-audit skips cleanly when target has no PWA manifest", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-pwa-skip-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "index.ts"), "export const ok = 1;\n");
    const res = spawnSync(process.execPath, [PWA_AUDIT, tmpDir], { encoding: "utf8" });
    assert.equal(res.status, 0);
    assert.match(res.stdout, /\[skip\]/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("pwa-audit fails on WCAG user-scalable=no, missing manifest id, and missing /sw.js no-store header", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-pwa-fail-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "public"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, "index.html"),
      '<html><head><meta name="viewport" content="width=device-width, user-scalable=no"><link rel="manifest" href="/manifest.webmanifest"></head></html>'
    );
    fs.writeFileSync(
      path.join(tmpDir, "public/manifest.webmanifest"),
      JSON.stringify({
        name: "Bad PWA",
        short_name: "Bad",
        start_url: "/",
        display: "standalone",
        background_color: "#000",
        theme_color: "#000",
        icons: [{ src: "/icon.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }],
      })
    );
    fs.writeFileSync(path.join(tmpDir, "public/sw.js"), "self.addEventListener('install', () => self.skipWaiting());");

    const res = spawnSync(process.execPath, [PWA_AUDIT, tmpDir], { encoding: "utf8" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Missing required 2026 string field "id"/);
    assert.match(res.stderr, /WCAG 2.2 AA violation/);
    assert.match(res.stderr, /Unconditional skipWaiting/);
    assert.match(res.stderr, /cache-trap/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("pwa-audit passes on a compliant 2026 PWA with _headers, controlled SW, and accessible viewport", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-pwa-pass-"));
  try {
    fs.mkdirSync(path.join(tmpDir, "public"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, "index.html"),
      '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple.png"></head></html>'
    );
    fs.writeFileSync(
      path.join(tmpDir, "public/manifest.webmanifest"),
      JSON.stringify({
        id: "/",
        name: "Modern PWA",
        short_name: "Modern",
        start_url: "/",
        display: "standalone",
        background_color: "#0d0f13",
        theme_color: "#0d0f13",
        icons: [
          { src: "/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/mask.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, "public/sw.js"),
      "self.addEventListener('message', (e) => { if (e.data?.type === 'SKIP_WAITING') self.skipWaiting(); }); self.addEventListener('fetch', () => {});"
    );
    fs.writeFileSync(path.join(tmpDir, "public/_headers"), "/sw.js\n  Cache-Control: no-store, no-cache, must-revalidate, max-age=0\n");

    const res = spawnSync(process.execPath, [PWA_AUDIT, tmpDir], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /\[ok\]/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
