#!/usr/bin/env node
/**
 * Portable UI Visual Evidence Capturer (Desktop 1280x800 + Mobile 390x844).
 * Usage: node .harness/scripts/capture-ui-evidence.mjs --spec <SPEC_ID> --url <URL> [--out <DIR>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function parseArgs(argv) {
  const out = { specId: '', url: '', outDir: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1] ?? '';
    if (flag === '--spec') { out.specId = next.trim(); i += 1; }
    else if (flag === '--url') { out.url = next.trim(); i += 1; }
    else if (flag === '--out') { out.outDir = next.trim(); i += 1; }
  }
  if (!out.specId || !out.url) {
    throw new Error('Usage: node .harness/scripts/capture-ui-evidence.mjs --spec <SPEC_ID> --url <URL> [--out <DIR>]');
  }
  if (!/^(https?|file):\/\//i.test(out.url)) {
    throw new Error(`Invalid --url "${out.url}". Expected http://, https://, or file://`);
  }
  const safeSpec = out.specId.replace(/[^A-Za-z0-9._-]/g, '_');
  out.resolvedOut = path.resolve(process.cwd(), out.outDir || path.join('.planning', 'evidence', safeSpec));
  return out;
}

function candidateRoots() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const roots = [process.cwd(), scriptDir, path.resolve(scriptDir, '../..')];
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (globalRoot) roots.push(path.dirname(globalRoot), globalRoot);
  } catch { /* ignore global npm lookup failure */ }
  const npxDir = path.join(os.homedir(), '.npm', '_npx');
  if (fs.existsSync(npxDir)) {
    for (const entry of fs.readdirSync(npxDir)) roots.push(path.join(npxDir, entry));
  }
  return roots;
}

async function loadPlaywright() {
  const pkgs = ['playwright', '@playwright/test', 'playwright-core'];
  for (const pkg of pkgs) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod;
      if (mod?.default?.chromium) return mod.default;
    } catch { /* try explicit search roots next */ }
  }
  for (const root of candidateRoots()) {
    const anchor = path.join(root, 'noop.js');
    const req = createRequire(anchor);
    for (const pkg of pkgs) {
      try {
        const resolved = req.resolve(pkg);
        const mod = await import(pathToFileURL(resolved).href);
        if (mod?.chromium) return mod;
        if (mod?.default?.chromium) return mod.default;
      } catch { /* continue searching */ }
    }
  }
  throw new Error('Playwright not found. Install playwright or @playwright/test locally or globally.');
}

async function launchChromium(chromium) {
  try {
    return await chromium.launch({ headless: true });
  } catch (primaryErr) {
    try {
      return await chromium.launch({ headless: true, channel: 'chrome' });
    } catch {
      throw primaryErr;
    }
  }
}

async function captureViewport(browser, url, outDir, cfg, consoleErrors) {
  const context = await browser.newContext({
    viewport: { width: cfg.width, height: cfg.height },
    deviceScaleFactor: 2,
    isMobile: cfg.isMobile,
    hasTouch: cfg.hasTouch,
  });
  try {
    const page = await context.newPage();
    page.on('pageerror', (err) => consoleErrors.push(`[${cfg.tag}:pageerror] ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[${cfg.tag}:console] ${msg.text()}`);
    });
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(350);
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await page.screenshot({ path: path.join(outDir, cfg.file), fullPage: false });
    return { file: cfg.file, width: cfg.width, height: cfg.height, overflowX };
  } finally {
    await context.close();
  }
}

async function main() {
  const { specId, url, resolvedOut } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(resolvedOut, { recursive: true });
  const { chromium } = await loadPlaywright();
  const browser = await launchChromium(chromium);
  const consoleErrors = [];
  try {
    const desktop = await captureViewport(browser, url, resolvedOut, {
      tag: 'desktop', file: 'desktop.png', width: 1280, height: 800, isMobile: false, hasTouch: false,
    }, consoleErrors);
    const mobile = await captureViewport(browser, url, resolvedOut, {
      tag: 'mobile', file: 'mobile.png', width: 390, height: 844, isMobile: true, hasTouch: true,
    }, consoleErrors);
    const evidence = { specId, url, capturedAt: new Date().toISOString(), desktop, mobile, consoleErrors };
    fs.writeFileSync(path.join(resolvedOut, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(`✅ UI evidence captured in ${resolvedOut} (mobile overflowX=${mobile.overflowX}, errors=${consoleErrors.length})`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`❌ UI evidence capture failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
