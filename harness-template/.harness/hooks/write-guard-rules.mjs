// Deterministic CSS token, componentization & Design System rules. Zero deps.
export { checkLocBudget, countTextLines, extractAddedLines } from "./write-guard-loc.mjs";

const STYLE_EXTS = new Set([".css", ".scss", ".tsx", ".jsx", ".njk"]);
const JSX_EXTS = new Set([".tsx", ".jsx"]);
const TS_EXTS = new Set([".ts", ".tsx"]);
const MAX_REPORTED_VIOLATIONS = 5;

const IMPORTANT_RE = /!\s*important\b/u;
const HEX_COLOR_RE = /(?<!&)#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z_-])/u;
const FUNC_COLOR_RE = /\b(?:rgba?|hsla?)\s*\(/u;
const TOKEN_FILE_RE =
  /\/(?:theme|tokens)\b|(?:tokens|variables|palette|tailwind\.config)\.[a-z]+$/iu;
const CONCORDIA_BAD_TOKEN_RE =
  /--mui-palette-[a-z0-9-]+|--color-on-surface[a-z0-9-]*|--color-danger\b/u;
const SX_PROP_RE = /\bsx\s*=\s*\{\{/u;
const STYLE_PROP_RE = /\bstyle\s*=\s*\{\{(?!\s*['"]--)/u;
const CONCORDIA_RAW_UI_RE = /<(TextField|Select|Popover|Menu|SelectPicker|TableCard)(?=[\s/>]|$)/u;
const TECLAT_RAW_UI_RE = /<(TextField|Select|Table)(?=[\s/>]|$)/u;
const SONNER_IMPORT_RE = /from\s+['"]sonner['"]/u;
const ACUTIS_ROLE_CMP_RE = /session\??\.user\??\.role\s*[!=]==/u;
const ACUTIS_FORBIDDEN_ROLE_RE =
  /(?:role|papel|code|ROLES)[^=\n]*[:=][^\n]*['"](?:FINANCEIRO|COMERCIAL)['"]/iu;
const COMPONENT_DEF_RE =
  /^(?:export\s+(?:default\s+)?)?(?:function\s+[A-Z][A-Za-z0-9_]*\s*[<(]|const\s+[A-Z][A-Za-z0-9_]*\s*(?::[^=]+)?=\s*(?:React\.)?(?:memo|forwardRef)?\s*\()/u;

const CONCORDIA_REPLACEMENTS = {
  TextField: "EditableField/DetailFormField from @/core/ui",
  Select: "EntityPicker/EntityInlineCombo from @/core/ui",
  Popover: "AnchoredPopover from @/core/ui",
  Menu: "EditorialContextMenu from @/core/ui",
  SelectPicker: "EntityPicker from @/core/ui (legacy SelectPicker is forbidden)",
  TableCard: "EditorialTableCard from @/core/ui (legacy TableCard is forbidden)",
};

const findFirst = (lines, fn) => lines.find(fn) || null;

function isSvgOrImportLine(text) {
  if (text.startsWith("import ") || text.startsWith("export ")) return true;
  if (text.includes("<svg") || text.includes("<path") || text.includes("url(#")) return true;
  return /\b(?:stroke|fill)\s*=\s*['"]#/u.test(text);
}

function checkNoImportant(ctx) {
  if (!STYLE_EXTS.has(ctx.ext)) return null;
  const hit = findFirst(ctx.addedLines, (l) => IMPORTANT_RE.test(l.text));
  return hit
    ? {
        id: "no-important",
        line: hit.line,
        message:
          "Avoid !important; fix CSS specificity with BEM selectors or Design System tokens.",
      }
    : null;
}

function checkNoHardcodedColor(ctx) {
  if (!STYLE_EXTS.has(ctx.ext) || TOKEN_FILE_RE.test(ctx.normPath)) return null;
  const hit = findFirst(
    ctx.addedLines,
    (l) => !isSvgOrImportLine(l.text) && (HEX_COLOR_RE.test(l.text) || FUNC_COLOR_RE.test(l.text)),
  );
  return hit
    ? {
        id: "no-hardcoded-color",
        line: hit.line,
        message:
          "Hardcoded color detected. Use Design System CSS variables (var(--color-*), --tonal-*, or theme tokens).",
      }
    : null;
}

function checkConcordiaTokens(ctx) {
  if (!STYLE_EXTS.has(ctx.ext)) return null;
  const hit = findFirst(ctx.addedLines, (l) => CONCORDIA_BAD_TOKEN_RE.test(l.text));
  return hit
    ? {
        id: "concordia-css-tokens",
        line: hit.line,
        message:
          "Legacy/unknown CSS token detected. Use Smart OKLCH tokens (var(--color-primary*), var(--color-text*), var(--color-error*), var(--tonal-canvas-bg)).",
      }
    : null;
}

function checkNoInlineStyleSx(ctx) {
  if (!JSX_EXTS.has(ctx.ext)) return null;
  const hit = findFirst(
    ctx.addedLines,
    (l) => SX_PROP_RE.test(l.text) || STYLE_PROP_RE.test(l.text),
  );
  return hit
    ? {
        id: "no-inline-style-sx",
        line: hit.line,
        message:
          "Inline style={{}} or sx={{}} detected. Move styling to external BEM CSS using var(--color-*) tokens (only dynamic '--var' bindings allowed).",
      }
    : null;
}

function checkConcordiaUiCatalog(ctx) {
  if (!JSX_EXTS.has(ctx.ext) || ctx.normPath.includes("/src/core/ui/")) return null;
  const hit = findFirst(ctx.addedLines, (l) => CONCORDIA_RAW_UI_RE.test(l.text));
  if (!hit) return null;
  const tag = hit.text.match(CONCORDIA_RAW_UI_RE)?.[1] || "primitive";
  return {
    id: "concordia-ui-catalog",
    line: hit.line,
    message: `Raw <${tag}> forbidden in module code. Use ${CONCORDIA_REPLACEMENTS[tag] || "@/core/ui"}.`,
  };
}

function checkTeclatUiCatalog(ctx) {
  if (!JSX_EXTS.has(ctx.ext) || !ctx.normPath.toLowerCase().includes("/obt-app/")) return null;
  if (!/from\s+['"]@mui\/material['"]/u.test(ctx.nextContent)) return null;
  const hit = findFirst(ctx.addedLines, (l) => TECLAT_RAW_UI_RE.test(l.text));
  if (!hit) return null;
  const tag = hit.text.match(TECLAT_RAW_UI_RE)?.[1] || "component";
  return {
    id: "teclat-ui-catalog",
    line: hit.line,
    message: `Raw @mui/material <${tag}> detected in obt-app. Use @obt/ui (OBTField, OBTSelect, OBTTable).`,
  };
}

function checkAcutisAtomicFolders(ctx) {
  const lower = ctx.normPath.toLowerCase();
  if (lower.includes("/components/ui/") || /\/components\/[^/]+\.tsx$/iu.test(lower)) {
    return {
      id: "acutis-atomic-folders",
      line: 1,
      message:
        "Acutis Atomic Design rule: place UI components in components/{atoms,molecules,organisms,templates}/ (no components/ui/ or root shims).",
    };
  }
  return null;
}

function checkAcutisSonner(ctx) {
  if (!TS_EXTS.has(ctx.ext)) return null;
  if (ctx.normPath.endsWith("/lib/notificacoes.ts") || ctx.normPath.endsWith("/app/layout.tsx")) {
    return null;
  }
  const hit = findFirst(ctx.addedLines, (l) => SONNER_IMPORT_RE.test(l.text));
  return hit
    ? {
        id: "acutis-no-direct-sonner",
        line: hit.line,
        message: "Do not import 'sonner' directly in Acutis Web. Use lib/notificacoes.ts helpers.",
      }
    : null;
}

function checkAcutisRbacRoles(ctx) {
  if (!TS_EXTS.has(ctx.ext)) return null;
  const hit = findFirst(
    ctx.addedLines,
    (l) => ACUTIS_ROLE_CMP_RE.test(l.text) || ACUTIS_FORBIDDEN_ROLE_RE.test(l.text),
  );
  return hit
    ? {
        id: "acutis-rbac-roles",
        line: hit.line,
        message:
          "Acutis DEC-roles/DEC-rbac-banco: do not compare session.user.role directly or introduce FINANCEIRO/COMERCIAL roles. Use podeAcessar(session?.user?.permissoes, ...).",
      }
    : null;
}

function countComponents(text) {
  if (!text) return 0;
  return text.split("\n").filter((line) => COMPONENT_DEF_RE.test(line)).length;
}

const isMonolithExempt = (ctx) =>
  !JSX_EXTS.has(ctx.ext) ||
  ctx.normPath.includes("/core/ui/") ||
  ctx.normPath.includes("/components/atoms/");

function checkComponentMonolith(ctx) {
  if (isMonolithExempt(ctx)) return null;
  const nextCount = countComponents(ctx.nextContent);
  const prevCount = ctx.existingContent === null ? 0 : countComponents(ctx.existingContent);
  if (nextCount <= 3 || (ctx.existingContent !== null && nextCount <= prevCount)) return null;
  return {
    id: "component-monolith",
    line: 1,
    message: `File defines ${nextCount} React components (max 3). Split into dedicated component modules and reuse DS primitives.`,
  };
}

const RULE_CHECKERS = {
  "no-important": checkNoImportant,
  "no-hardcoded-color": checkNoHardcodedColor,
  "concordia-css-tokens": checkConcordiaTokens,
  "no-inline-style-sx": checkNoInlineStyleSx,
  "concordia-ui-catalog": checkConcordiaUiCatalog,
  "teclat-ui-catalog": checkTeclatUiCatalog,
  "acutis-atomic-folders": checkAcutisAtomicFolders,
  "acutis-no-direct-sonner": checkAcutisSonner,
  "acutis-rbac-roles": checkAcutisRbacRoles,
  "component-monolith": checkComponentMonolith,
};

export function evaluateDesignSystemRules(ctx) {
  if (ctx.isTest) return [];
  const violations = [];
  for (const ruleId of ctx.dsRules || []) {
    const hit = RULE_CHECKERS[ruleId]?.(ctx);
    if (hit) violations.push(hit);
    if (violations.length >= MAX_REPORTED_VIOLATIONS) break;
  }
  return violations;
}
