import { MCPToolDefinition } from "./dev-tools.js";
import { createSurgicalGrepTool } from "./surgical-grep.js";

/**
 * Decision Tools
 *
 * decision_evaluate — Motor de decisão ultrarrápido (System 1) via Gemini Decision 1
 *   (gemini-decision-1). Avalia em lote até 1.000 perguntas tipadas (noul, choice, score)
 *   com 0 tokens de saída e latência de ~200ms.
 *
 * decision_check — Checagem atômica booleana (noul) rápida sobre código, diff ou texto.
 * surgical_grep / jev_grep — Busca lexical cirúrgica local via ripgrep (--json) com fallback JS.
 */

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const DECISIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/decisions";

interface DecisionQuestion {
  type: "noul" | "choice" | "score";
  instructions: string;
  criteria?: Record<string, string> | string[];
}

interface DecisionCheckAnswer {
  noul?: number;
  confidence?: number;
}

interface DecisionApiResponse {
  answers?: Record<string, DecisionCheckAnswer | undefined>;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeQuestion(raw: unknown): DecisionQuestion | null {
  if (!isRecord(raw)) return null;
  const qType = raw.type;
  if (qType !== "noul" && qType !== "choice" && qType !== "score") return null;
  const instructions = typeof raw.instructions === "string" ? raw.instructions : "";
  const item: DecisionQuestion = { type: qType, instructions };

  if (qType === "score" && isRecord(raw.criteria)) {
    const record = raw.criteria;
    item.criteria = Object.keys(record)
      .sort()
      .map((k) => `${k}: ${String(record[k])}`);
  } else if (Array.isArray(raw.criteria)) {
    item.criteria = raw.criteria.map((c) => String(c));
  } else if (isRecord(raw.criteria)) {
    item.criteria = Object.fromEntries(
      Object.entries(raw.criteria).map(([k, v]) => [k, String(v)])
    );
  }
  return item;
}

async function callGeminiDecisions(
  input: string,
  questions: Record<string, unknown>
): Promise<DecisionApiResponse> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.JEV_API_KEY;

  if (!apiKey) {
    throw new Error(
      "⚠️ [GEMINI_API_KEY NÃO CONFIGURADA] Defina a variável de ambiente GEMINI_API_KEY para utilizar o Gemini Decision 1."
    );
  }

  const normalizedQuestions: Record<string, DecisionQuestion> = {};
  for (const [key, q] of Object.entries(questions)) {
    const normalized = normalizeQuestion(q);
    if (normalized) normalizedQuestions[key] = normalized;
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

  return (await res.json()) as DecisionApiResponse;
}

const SURGICAL_GREP_DESC =
  "Busca lexical cirúrgica local via ripgrep (--json, todas as ocorrências ranqueadas por densidade, com limite de bytes e fallback JS). Use antes de abrir arquivos inteiros para economizar tokens.";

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
    handler: async (rawArgs: unknown) => {
      try {
        const args = isRecord(rawArgs) ? rawArgs : {};
        if (!args.input || !isRecord(args.questions)) {
          return text("Erro: 'input' (string) e 'questions' (objeto de perguntas) são obrigatórios.");
        }

        const data = await callGeminiDecisions(String(args.input), args.questions);
        return text(JSON.stringify(data, null, 2));
      } catch (err: unknown) {
        return text(`❌ ${getErrorMessage(err)}`);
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
    handler: async (rawArgs: unknown) => {
      try {
        const args = isRecord(rawArgs) ? rawArgs : {};
        if (!args.input || !args.instruction) {
          return text("Erro: 'input' e 'instruction' são obrigatórios.");
        }

        const data = await callGeminiDecisions(String(args.input), {
          check: {
            type: "noul",
            instructions: String(args.instruction),
          },
        });

        const checkAnswer = data.answers?.check;
        const probabilityYes = typeof checkAnswer?.noul === "number" ? checkAnswer.noul : 0;
        const isYes = probabilityYes >= 0.5;
        const confidence =
          typeof checkAnswer?.confidence === "number"
            ? checkAnswer.confidence
            : Math.max(probabilityYes, 1 - probabilityYes);

        return text(
          JSON.stringify(
            {
              instruction: String(args.instruction),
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
      } catch (err: unknown) {
        return text(`❌ ${getErrorMessage(err)}`);
      }
    },
  },
  createSurgicalGrepTool("surgical_grep", SURGICAL_GREP_DESC),
  createSurgicalGrepTool(
    "jev_grep",
    "[Alias canônico de surgical_grep] Busca lexical cirúrgica local via ripgrep (--json) com ranking por densidade e fallback JS."
  ),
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
    handler: async (rawArgs: unknown) => {
      try {
        const args = isRecord(rawArgs) ? rawArgs : {};
        const rawPrimitive = args.primitive;
        const primitive: DecisionQuestion["type"] =
          rawPrimitive === "choice" || rawPrimitive === "score" || rawPrimitive === "noul"
            ? rawPrimitive
            : "noul";
        const prompt = String(args.prompt ?? "");

        const questionDef: DecisionQuestion = { type: primitive, instructions: prompt };
        if (primitive === "choice" && Array.isArray(args.choices)) {
          questionDef.criteria = Object.fromEntries(
            args.choices.map((c) => {
              const s = String(c);
              return [s, s];
            })
          );
        }

        const data = await callGeminiDecisions(prompt, { main: questionDef });
        return text(JSON.stringify(data, null, 2));
      } catch (err: unknown) {
        return text(`❌ ${getErrorMessage(err)}`);
      }
    },
  },
];
