// LOC budget, ratchet, and added-line diff helpers for write-guard. Zero deps.
const WAIVER_MARKERS = [
  "omni-guard-ignore",
  "concordia-check-ignore",
  "standards-ignore",
  "stylelint-disable",
];
const PURE_COMMENT_RE = /^(?:\/\/|\/\*|\*|\{\/\*|<!--|\{#)/u;

export function countTextLines(text) {
  if (!text) return 0;
  const parts = text.split("\n");
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

function checkExistingFileLoc({ existingLoc, nextLoc, limit }) {
  if (existingLoc <= limit && nextLoc > limit) {
    return {
      id: "loc-ceiling-crossed",
      message: `Edit pushes file from ${existingLoc} to ${nextLoc} LOC (> ${limit} budget). Extract helper/subcomponent first.`,
    };
  }
  if (existingLoc > limit && nextLoc > existingLoc) {
    return {
      id: "loc-ratchet-regression",
      message: `Legacy oversized file grew from ${existingLoc} to ${nextLoc} LOC (budget ${limit}). Progressive ratchet forbids net line growth; extract code instead.`,
    };
  }
  return null;
}

export function checkLocBudget({ existingLoc, nextLoc, maxLoc, isTest }) {
  const limit = isTest ? Math.max(maxLoc, 500) : maxLoc;
  if (existingLoc === null) {
    return nextLoc > limit
      ? {
          id: "loc-budget-exceeded",
          message: `New file has ${nextLoc} LOC (> ${limit} budget). Split into smaller modules before writing.`,
        }
      : null;
  }
  return checkExistingFileLoc({ existingLoc, nextLoc, limit });
}

function buildLineCounts(text) {
  const counts = new Map();
  if (!text) return counts;
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed) counts.set(trimmed, (counts.get(trimmed) || 0) + 1);
  }
  return counts;
}

function isSkippableAddedLine(trimmed) {
  if (PURE_COMMENT_RE.test(trimmed)) return true;
  return WAIVER_MARKERS.some((marker) => trimmed.includes(marker));
}

export function extractAddedLines(existingContent, nextContent) {
  const existingCounts = buildLineCounts(existingContent);
  const added = [];
  const lines = String(nextContent || "").split("\n");

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const prevCount = existingCounts.get(trimmed) || 0;
    if (prevCount > 0) {
      existingCounts.set(trimmed, prevCount - 1);
    } else if (!isSkippableAddedLine(trimmed)) {
      added.push({ line: i + 1, text: trimmed });
    }
  }
  return added;
}
