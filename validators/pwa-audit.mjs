#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'vendor', '.git', '.next', 'coverage', 'mcp_dev', '.harness']);

function findFiles(rootDir, matcher, maxDepth = 5, depth = 0) {
  if (depth > maxDepth || !fs.existsSync(rootDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findFiles(fullPath, matcher, maxDepth, depth + 1));
    } else if (matcher(entry.name, fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

function auditManifest(manifestPath, findings) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    findings.push(`[manifest] Invalid JSON in ${manifestPath}: ${err.message}`);
    return;
  }
  for (const field of ['id', 'name', 'short_name', 'start_url', 'display', 'background_color', 'theme_color']) {
    if (!manifest[field] || typeof manifest[field] !== 'string') {
      findings.push(`[manifest] Missing required 2026 string field "${field}" in ${path.basename(manifestPath)}`);
    }
  }
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const has192 = icons.some((i) => String(i.sizes || '').includes('192x192'));
  const has512 = icons.some((i) => String(i.sizes || '').includes('512x512'));
  const hasMaskable = icons.some((i) => String(i.purpose || '').trim() === 'maskable');
  const hasCombinedAnyMaskable = icons.some((i) => {
    const p = String(i.purpose || '');
    return p.includes('any') && p.includes('maskable');
  });
  if (!has192 || !has512) findings.push('[manifest] Icons must include both 192x192 and 512x512 PNG sizes');
  if (!hasMaskable) findings.push('[manifest] Icons must include a dedicated {"purpose": "maskable"} entry');
  if (hasCombinedAnyMaskable) findings.push('[manifest] Anti-pattern: separate "purpose": "any" and "maskable" icons');
}

function auditIndexHtml(targetDir, manifestDir, findings) {
  const candidates = [
    path.join(targetDir, 'index.html'),
    path.join(path.dirname(manifestDir), 'index.html'),
    path.join(manifestDir, 'index.html'),
  ];
  const htmlPath = candidates.find((p) => fs.existsSync(p));
  if (!htmlPath) return;
  const html = fs.readFileSync(htmlPath, 'utf8');
  if (!/rel=["']manifest["']/i.test(html)) findings.push('[html] index.html missing <link rel="manifest">');
  if (!/rel=["']apple-touch-icon["']/i.test(html)) findings.push('[html] index.html missing <link rel="apple-touch-icon">');
  if (!/viewport-fit=cover/i.test(html)) findings.push('[html] viewport meta missing viewport-fit=cover for Safe-Areas');
  if (/user-scalable\s*=\s*(no|0)/i.test(html) || /maximum-scale\s*=\s*1(\.0)?\b/i.test(html)) {
    findings.push('[a11y] WCAG 2.2 AA violation: remove user-scalable=no / maximum-scale=1.0 from viewport');
  }
}

function auditServiceWorkerAndHeaders(targetDir, manifestDir, findings) {
  const swCandidates = [
    path.join(manifestDir, 'sw.js'),
    path.join(manifestDir, 'service-worker.js'),
    ...findFiles(targetDir, (name) => name === 'sw.js' || name === 'sw.ts' || name === 'service-worker.js'),
  ];
  const swPath = swCandidates.find((p) => fs.existsSync(p));
  if (!swPath) {
    findings.push('[sw] No Service Worker (sw.js / service-worker.js) found for PWA');
    return;
  }
  const swCode = fs.readFileSync(swPath, 'utf8');
  if (!swCode.includes('fetch')) findings.push('[sw] Service Worker missing fetch handler for offline resilience');
  if (swCode.includes('skipWaiting()') && !swCode.includes('SKIP_WAITING')) {
    findings.push('[sw] Unconditional skipWaiting() detected without controlled SKIP_WAITING message opt-in');
  }

  const headerFiles = [
    path.join(manifestDir, '_headers'),
    path.join(targetDir, 'public/_headers'),
    path.join(targetDir, '_headers'),
    path.join(targetDir, 'vercel.json'),
    path.join(targetDir, 'netlify.toml'),
    ...findFiles(targetDir, (name) => name === 'index.ts' || name === 'server.ts' || name.endsWith('nginx.conf')),
  ].filter((p, idx, arr) => arr.indexOf(p) === idx && fs.existsSync(p));

  const hasSwNoCache = headerFiles.some((file) => {
    const text = fs.readFileSync(file, 'utf8');
    return text.includes('sw.js') && (text.includes('no-store') || text.includes('no-cache'));
  });
  if (!hasSwNoCache) {
    findings.push('[cache-trap] Missing Cache-Control: no-store/no-cache rule for /sw.js (e.g. public/_headers or server)');
  }
}

const targetDir = path.resolve(process.argv[2] || '.');
const manifests = findFiles(targetDir, (name) => name === 'manifest.webmanifest' || (name === 'manifest.json' && !targetDir.includes('chrome')));
const pwaManifests = manifests.filter((m) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(m, 'utf8'));
    return Boolean(parsed.start_url || parsed.display || parsed.icons);
  } catch {
    return m.endsWith('.webmanifest');
  }
});

if (pwaManifests.length === 0) {
  console.log('  [skip] No PWA Web App Manifest detected.');
  process.exit(0);
}

const findings = [];
for (const manifestPath of pwaManifests) {
  const rel = path.relative(targetDir, manifestPath) || path.basename(manifestPath);
  const localFindings = [];
  auditManifest(manifestPath, localFindings);
  auditIndexHtml(targetDir, path.dirname(manifestPath), localFindings);
  auditServiceWorkerAndHeaders(targetDir, path.dirname(manifestPath), localFindings);
  for (const item of localFindings) findings.push(`${rel}: ${item}`);
}

if (findings.length > 0) {
  for (const f of findings) console.error(`  × ${f}`);
  process.exit(1);
}

console.log(`  [ok] ${pwaManifests.length} PWA manifest(s) conform to 2026 Omni PWA standards.`);
