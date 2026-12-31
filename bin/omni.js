#!/usr/bin/env node
import { spawnSync, spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import { runDoctor } from "./commands/doctor.mjs";
import { runValidate } from "./commands/validate.mjs";
import { runScan } from "./commands/scan.mjs";
import { runInit } from "./commands/init.mjs";
import { runOverlay } from "./commands/overlay.mjs";
import { runInsights } from "./commands/insights.mjs";
import { runEvalSkill } from "./commands/eval-skill.mjs";
import { runScout } from "./commands/scout.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const command = process.argv[2] || "help";
const args = process.argv.slice(3);

function showHelp() {
  console.log(`
🌐 Omni Dev Harness CLI (omni)
Version: 1.0.0

Comandos disponíveis:
  omni doctor         Verifica toolchain poliglota no PATH (--stack, --json)
  omni scan [dir]     Escaneia projeto em modo read-only (--json)
  omni validate       Executa validador poliglota com suporte a --strict, --receipt e --overlay
  omni verify         Executa o sensor determinístico de pre-commit
  omni harden         Executa a esteira completa dos portões de qualidade (Hardening Sensor)
  omni audit          Executa auditoria semântica ultrarrápida no diff via Gemini Decision 1
  omni mcp            Inicia o servidor MCP oficial Omni Dev via Stdio
  omni init [dir]     Inicializa ou atualiza o harness no projeto alvo (--mode in-repo|overlay)
  omni overlay        Gerencia shadow overlays em ~/.argus/overlays/<slug>/ (init, export, import)
  omni eval-skill     Avalia edição de skill via A/B eval (SHIP / DROP_ZERO_LIFT / DROP_REGRESSION)
  omni scout [dir]    Scanner pre-flight 0-token de arquivos frios acima do orçamento (--json)
  omni insights       Exibe métricas de consumo de tokens e leituras bloqueadas (--week, --json)
  omni help           Exibe esta mensagem de ajuda
`);
}

switch (command) {
  case "doctor": {
    process.exitCode = runDoctor(args);
    break;
  }

  case "scan": {
    process.exitCode = runScan(args);
    break;
  }

  case "validate": {
    process.exitCode = runValidate(args);
    break;
  }

  case "verify": {
    const localHook = path.resolve(process.cwd(), ".harness/hooks/pre-commit-check.sh");
    const fallbackHook = path.resolve(ROOT_DIR, "harness-template/.harness/hooks/pre-commit-check.sh");
    const targetScript = fs.existsSync(localHook) ? localHook : fallbackHook;

    console.log(`🔍 [OMNI] Executando pre-commit sensor: ${path.basename(targetScript)}`);
    const res = spawnSync("bash", [targetScript, ...args], { stdio: "inherit" });
    process.exit(res.status ?? 0);
    break;
  }

  case "harden": {
    const localHook = path.resolve(process.cwd(), ".harness/hooks/hardening-sensor.sh");
    const fallbackHook = path.resolve(ROOT_DIR, "harness-template/.harness/hooks/hardening-sensor.sh");
    const targetScript = fs.existsSync(localHook) ? localHook : fallbackHook;

    console.log(`🔬 [OMNI] Executando Hardening Sensor: ${path.basename(targetScript)}`);
    const res = spawnSync("bash", [targetScript, ...args], { stdio: "inherit" });
    process.exit(res.status ?? 0);
    break;
  }

  case "audit": {
    const auditScript = path.resolve(ROOT_DIR, "harness-template/.harness/hooks/decision-guard.mjs");
    const res = spawnSync("node", [auditScript, ...args], { stdio: "inherit" });
    process.exit(res.status ?? 0);
    break;
  }

  case "mcp": {
    const mcpDist = path.resolve(ROOT_DIR, "mcp-template/dist/index.js");
    if (!fs.existsSync(mcpDist)) {
      console.error("❌ [OMNI MCP] Build não encontrado. Compile com 'npm run build' dentro de mcp-template.");
      process.exit(1);
    }
    const proc = spawn("node", [mcpDist, ...args], { stdio: "inherit" });
    proc.on("exit", (code) => process.exit(code ?? 0));
    break;
  }

  case "forge": {
    console.error("⚠️  [OMNI] O comando 'omni forge' e o dashboard na porta 4200 foram aposentados.");
    console.error("🚀 Utilize o Argus HQ em: http://127.0.0.1:4300");
    process.exit(1);
    break;
  }

  case "init": {
    process.exitCode = runInit(args);
    break;
  }

  case "overlay": {
    process.exitCode = runOverlay(args);
    break;
  }

  case "insights": {
    process.exitCode = runInsights(args);
    break;
  }

  case "eval-skill": {
    process.exitCode = runEvalSkill(args);
    break;
  }

  case "scout": {
    process.exitCode = runScout(args);
    break;
  }

  case "--help":
  case "-h":
  case "help":
  default:
    showHelp();
    if (command !== "help" && command !== "--help" && command !== "-h") {
      process.exit(1);
    }
    break;
}
