import fs from "fs";
import path from "path";
import { MCPToolDefinition } from "./dev-tools.js";

/**
 * JEV Tools
 *
 * jev_decision — Proxy para o modelo Jev (TypeSafe AI) via HTTP.
 *   Exige JEV_API_URL e JEV_API_KEY. Sem configuração, retorna aviso explícito:
 *   NÃO existe fallback local (um "Sistema 1" falso com confiança inventada
 *   induziria o agente a decidir com base em ruído).
 *
 * jev_grep — Busca lexical local (sem modelo) que devolve apenas trechos com
 *   contexto e links file#Lnn, evitando carregar arquivos inteiros no prompt.
 */

const MAX_FILE_BYTES = 512 * 1024;
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".stryker-tmp"]);
const CODE_EXT = /\.(ts|tsx|js|jsx|json|md|sql|prisma|go|py)$/;

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

export const jevTools: MCPToolDefinition[] = [
  {
    name: "jev_decision",
    description:
      "Decisão tipada via modelo Jev (Choice, Score ou Noul/Booleano) com probabilidades calibradas. Requer JEV_API_URL e JEV_API_KEY configurados.",
    inputSchema: {
      type: "object",
      properties: {
        primitive: { type: "string", enum: ["choice", "score", "noul"] },
        prompt: { type: "string", description: "Contexto/pergunta a decidir." },
        choices: { type: "array", items: { type: "string" }, description: "Obrigatório para 'choice'." },
        scale: {
          type: "object",
          properties: { min: { type: "number" }, max: { type: "number" } },
          description: "Intervalo para 'score' (default 0–10)."
        }
      },
      required: ["primitive", "prompt"]
    },
    handler: async (args) => {
      const endpoint = process.env.JEV_API_URL;
      const apiKey = process.env.JEV_API_KEY;

      if (!endpoint || !apiKey) {
        return text(
          "⚠️ [JEV NÃO CONFIGURADO] Defina JEV_API_URL e JEV_API_KEY no ambiente do servidor MCP. " +
            "Sem o modelo, não há decisão confiável. Decida pelo raciocínio do próprio agente."
        );
      }

      if (args.primitive === "choice" && (!Array.isArray(args.choices) || args.choices.length < 2)) {
        return text("Erro: a primitiva 'choice' exige ao menos 2 opções em 'choices'.");
      }

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            primitive: args.primitive,
            prompt: args.prompt,
            choices: args.choices,
            scale: args.scale ?? { min: 0, max: 10 }
          }),
          signal: AbortSignal.timeout(5000)
        });

        if (!res.ok) {
          return text(`❌ [JEV] HTTP ${res.status} ${res.statusText}. Verifique endpoint e credenciais.`);
        }
        return text(JSON.stringify(await res.json(), null, 2));
      } catch (err: any) {
        return text(`❌ [JEV] Falha de rede/timeout: ${err?.message ?? String(err)}`);
      }
    }
  },
  {
    name: "jev_grep",
    description:
      "Busca lexical local (sem modelo) que retorna só os trechos relevantes com contexto e link file#Lnn. Use antes de abrir arquivos inteiros para economizar tokens.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Termo, símbolo ou padrão (ex: 'tenant_id', 'OrderRepository')." },
        targetDir: { type: "string", description: "Diretório alvo (default: 'src')." },
        maxResults: { type: "number", description: "Máximo de trechos (default: 5)." }
      },
      required: ["query"]
    },
    handler: async (args) => {
      const query = String(args.query ?? "").trim().toLowerCase();
      const root = path.resolve(process.cwd(), args.targetDir || "src");
      const maxResults = Number(args.maxResults) || 5;

      if (!query) return text("Erro: forneça uma query.");
      if (!fs.existsSync(root)) return text(`Diretório '${root}' não encontrado.`);

      const snippets: string[] = [];

      const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (snippets.length >= maxResults) return;
          if (IGNORED_DIRS.has(entry.name)) continue;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
            continue;
          }
          if (!CODE_EXT.test(entry.name) || fs.statSync(full).size > MAX_FILE_BYTES) continue;

          const lines = fs.readFileSync(full, "utf8").split("\n");
          const hit = lines.findIndex((l) => l.toLowerCase().includes(query));
          if (hit === -1) continue;

          const start = Math.max(0, hit - 2);
          const end = Math.min(lines.length, hit + 4);
          const body = lines.slice(start, end).map((l, i) => `${start + i + 1}: ${l}`).join("\n");
          snippets.push(`📌 ${path.relative(process.cwd(), full)}#L${hit + 1}\n\`\`\`\n${body}\n\`\`\``);
        }
      };

      walk(root);

      if (snippets.length === 0) {
        return text(`🔍 [JEV-GREP] Nada encontrado para '${args.query}' em '${path.relative(process.cwd(), root)}'.`);
      }
      return text(`🔍 [JEV-GREP] ${snippets.length} trecho(s):\n\n${snippets.join("\n\n")}`);
    }
  }
];
