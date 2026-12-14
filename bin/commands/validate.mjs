import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { getOverlayDir } from "./overlay.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");

function parseValidateArgs(args) {
  let overlaySlug = "";
  let hasReceipt = false;
  let hasTarget = false;
  const forwarded = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--overlay" && args[i + 1]) {
      overlaySlug = args[++i];
    } else if (arg.startsWith("--overlay=")) {
      overlaySlug = arg.slice("--overlay=".length);
    } else if (arg === "--receipt") {
      hasReceipt = true;
      forwarded.push(arg);
      if (args[i + 1]) forwarded.push(args[++i]);
    } else if (arg.startsWith("--receipt=")) {
      hasReceipt = true;
      forwarded.push(arg);
    } else {
      if (!arg.startsWith("-")) hasTarget = true;
      forwarded.push(arg);
    }
  }

  return { overlaySlug, hasReceipt, hasTarget, forwarded };
}

export function runValidate(args = []) {
  const validateScript = path.resolve(ROOT_DIR, "validators/omni-validate.sh");
  const { overlaySlug, hasReceipt, hasTarget, forwarded } = parseValidateArgs(args);

  if (overlaySlug) {
    let overlayDir;
    try {
      overlayDir = getOverlayDir(overlaySlug);
    } catch (err) {
      console.error(`[omni validate] ${err.message}`);
      return 1;
    }

    if (!fs.existsSync(overlayDir)) {
      console.error(`[omni validate] Overlay not found: ${overlaySlug} (${overlayDir})`);
      return 1;
    }

    if (!hasTarget) {
      const metaPath = path.join(overlayDir, "overlay.json");
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
          if (meta.targetDir) forwarded.unshift(meta.targetDir);
        } catch {
          // ignore malformed overlay.json
        }
      }
    }

    forwarded.push("--mode", "overlay", "--overlay-dir", overlayDir);
    if (!hasReceipt) {
      forwarded.push("--receipt", path.join(overlayDir, "reports", "verification-receipt.json"));
    }
  }

  const res = spawnSync("bash", [validateScript, ...forwarded], {
    stdio: "inherit",
  });
  return res.status ?? 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runValidate(process.argv.slice(2)));
}
