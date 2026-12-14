import fs from "fs";
import path from "path";
import { MCPToolDefinition } from "./dev-tools.js";

/**
 * Decision Tools
 *
 * decision_evaluate — Motor de decisão ultrarrápido (System 1) via Gemini Decision 1
 *   (gemini-decision-1). Avalia em lote até 1.000 perguntas tipadas (noul, choice, score)
 *   com 0 tokens de saída e latência de ~200ms.
 *   Requer GEMINI_API_KEY no ambiente.
 *
 * decision_check — Checagem atômica booleana (noul) rápida sobre código, diff ou texto.
 *
 * surgical_grep — Busca lexical cirúrgica local (sem modelo) que retorna apenas
 *   os trechos relevantes com contexto e links file#Lnn para poupar tokens de contexto.
 */

const MAX_FILE_BYTES = 512 * 1024;
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".stryker-tmp"]);
const CODE_EXT = /\.(ts|tsx|js|jsx|json|md|sql|prisma|go|py|cs)$/;

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const DECISIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions";

async function callGeminiDecisions(input: string, questions: Record<string, any>) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.JEV_API_KEY;

  if (!apiKey) {
    throw new Error(
      "⚠️ [GEMINI_API_KEY NÃO CONFIGURADA] Defina a variável de ambiente GEMINI_API_KEY para utilizar o Gemini Decision 1."
    );
  }

  // Normalização defensiva para DX amigável
  const normalizedQuestions: Record<string, any> = {};
  for (const [key, q] of Object.entries(questions)) {
    if (!q || typeof q !== "object") continue;
    const item = { ...q };

    // Para score, 'criteria' deve ser um array de strings (rubrica ordenada de 2 a 255 níveis)
    if (item.type === "score" && item.criteria && !Array.isArray(item.criteria) && typeof item.criteria === "object") {
      item.criteria = Object.keys(item.criteria)
        .sort()
        .map((k) => `${k}: ${item.criteria[k]}`);
    }

    normalizedQuestions[key] = item;
  }

  const res = await fetch(DECISIONS_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model: "gemini-decision-1",
      input,
      questions: normalizedQuestions,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new Error(`[Gemini Decisions API] HTTP ${res.status} ${res.statusText}: ${errorText}`);
  }

  return await res.json();
}

export const decisionTools: MCPToolDefinition[] = [
  {
    name: "decision_evaluate",
    description:
      "Avaliação semântica ultrarrápida (System 1) via Gemini Decision 1 com 0 tokens de saída. Avalia em lote perguntas estruturadas (noul/booleano, choice/múltipla escolha, score/rubrica) sobre código, diffs, specs ou logs.",
    inputSchema: {
      type: "object",
      properties: {
        input: {
          type: "string",
          description: "O contexto a ser avaliado: código-fonte, git diff, documento, spec ou log de erro.",
        },
        questions: {
          type: "object",
          description:
            "Mapa de perguntas. Cada chave contém { type: 'noul' | 'choice' | 'score', instructions: '...', criteria?: { op1: '...', op2: '...' } }.",
        },
      },
      required: ["input", "questions"],
    },
    handler: async (args) => {
      try {
        if (!args.input || !args.questions || typeof args.questions !== "object") {
          return text("Erro: 'input' (string) e 'questions' (objeto de perguntas) são obrigatórios.");
        }

        const data = await callGeminiDecisions(String(args.input), args.questions);
        return text(JSON.stringify(data, null, 2));
      } catch (err: any) {
        return text(`❌ ${err?.message ?? String(err)}`);
      }
    },
  },
  {
    name: "decision_check",
    description:
      "Checagem booleana rápida (noul) via Gemini Decision 1. Retorna a probabilidade calibrada (0.0 a 1.0) de uma afirmação sobre o código/diff.",
    inputSchema: {
      type: "object",
      properties: {
        input: {
          type: "string",
          description: "Trecho de código, git diff ou texto a ser verificado.",
        },
        instruction: {
          type: "string",
          description: "Pergunta Sim/Não direta (ex: 'O código utiliza o tipo any explícito?')",
        },
      },
      required: ["input", "instruction"],
    },
    handler: async (args) => {
      try {
        if (!args.input || !args.instruction) {
          return text("Erro: 'input' e 'instruction' são obrigatórios.");
        }

        const data = await callGeminiDecisions(String(args.input), {
          check: {
            type: "noul",
            instructions: String(args.instruction),
          },
        });

        const checkAnswer = (data as any)?.answers?.check;
        const probabilityYes = typeof checkAnswer?.noul === "number" ? checkAnswer.noul : 0;
        const isYes = probabilityYes >= 0.5;
        const confidence = typeof checkAnswer?.confidence === "number" ? checkAnswer.confidence : Math.max(probabilityYes, 1 - probabilityYes);

        return text(
          JSON.stringify(
            {
              instruction: args.instruction,
              answer: isYes ? "SIM" : "NÃO",
              isYes,
              probabilityYes: Number(probabilityYes.toFixed(4)),
              confidence: Number(confidence.toFixed(4)),
              raw: checkAnswer,
            },
            null,
            2
          )
        );
      } catch (err: any) {
        return text(`❌ ${err?.message ?? String(err)}`);
      }
    },
  },
  {
    name: "surgical_grep",
    description:
      "Busca lexical cirúrgica local (sem modelo) que retorna apenas trechos relevantes com contexto e links file#Lnn. Use antes de abrir arquivos inteiros para economizar tokens de contexto.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Termo, símbolo ou padrão (ex: 'tenant_id', 'OrderRepository')." },
        targetDir: { type: "string", description: "Diretório alvo (default: 'src')." },
        maxResults: { type: "number", description: "Máximo de trechos retornados (default: 5)." },
      },
      required: ["query"],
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
        return text(`🔍 [SURGICAL-GREP] Nada encontrado para '${args.query}' em '${path.relative(process.cwd(), root)}'.`);
      }
      return text(`🔍 [SURGICAL-GREP] ${snippets.length} trecho(s):\n\n${snippets.join("\n\n")}`);
    },
  },
  {
    name: "jev_decision",
    description:
      "[Retrocompatibilidade] Alias para decision_evaluate / decision_check usando o Gemini Decision 1 nativo.",
    inputSchema: {
      type: "object",
      properties: {
        primitive: { type: "string", enum: ["choice", "score", "noul"] },
        prompt: { type: "string", description: "Contexto/pergunta a decidir." },
        choices: { type: "array", items: { type: "string" }, description: "Opções para 'choice'." },
        scale: {
          type: "object",
          properties: { min: { type: "number" }, max: { type: "number" } },
          description: "Intervalo para 'score'.",
        },
      },
      required: ["primitive", "prompt"],
    },
    handler: async (args) => {
      try {
        const primitive = args.primitive || "noul";
        const prompt = String(args.prompt);

        let questionDef: any = { type: primitive, instructions: prompt };
        if (primitive === "choice" && Array.isArray(args.choices)) {
          questionDef.criteria = Object.fromEntries(args.choices.map((c: string) => [c, c]));
        }

        const data = await callGeminiDecisions(prompt, { main: questionDef });
        return text(JSON.stringify(data, null, 2));
      } catch (err: any) {
        return text(`❌ ${err?.message ?? String(err)}`);
      }
    },
  },
];
