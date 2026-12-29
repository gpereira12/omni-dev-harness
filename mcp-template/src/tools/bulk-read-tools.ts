import { z } from "zod";
import { MCPToolDefinition } from "./dev-tools.js";
import {
  BulkModelAdapter,
  BulkModelOutput,
  createDefaultAdapters,
  deterministicFallback,
  ProviderCircuitBreaker,
} from "./bulk-read-providers.js";
import {
  buildBulkPrompt,
  formatBoundedXml,
  loadTargetFiles,
  verifyCitations,
} from "./bulk-read-io.js";

const DEFAULT_MAX_TOKENS = 2500;
const DEFAULT_TIMEOUT_MS = 30_000;

export const BulkReadInputSchema = z
  .object({
    question: z.string().trim().min(1, "question é obrigatória"),
    paths: z.array(z.string().trim().min(1)).optional(),
    glob: z.string().trim().min(1).optional(),
    maxTokens: z.number().int().min(100).max(8000).optional(),
  })
  .refine((data) => (data.paths && data.paths.length > 0) || Boolean(data.glob), {
    message: "Informe ao menos 'paths' ou 'glob'.",
  });

export type BulkReadInput = z.infer<typeof BulkReadInputSchema>;

export interface BulkReadDeps {
  adapters?: BulkModelAdapter[];
  circuitBreaker?: ProviderCircuitBreaker;
  timeoutMs?: number;
  cwd?: string;
}

export interface BulkReadStats {
  provider: string;
  filesRead: number;
  rawChars: number;
  rawTokensEstimate: number;
  outputChars: number;
  outputTokensEstimate: number;
  verifiedCitations: number;
  droppedCitations: number;
}

const sharedBreaker = new ProviderCircuitBreaker();

function emptyStats(text: string): BulkReadStats {
  return {
    provider: "none",
    filesRead: 0,
    rawChars: 0,
    rawTokensEstimate: 0,
    outputChars: text.length,
    outputTokensEstimate: Math.ceil(text.length / 4),
    verifiedCitations: 0,
    droppedCitations: 0,
  };
}

export async function runBulkRead(
  rawArgs: unknown,
  deps: BulkReadDeps = {}
): Promise<{ text: string; stats: BulkReadStats }> {
  const parsed = BulkReadInputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    const msg = `Erro de validação: ${parsed.error.issues.map((i) => i.message).join("; ")}`;
    return { text: msg, stats: emptyStats(msg) };
  }

  const input = parsed.data;
  const cwd = deps.cwd ?? process.cwd();
  const maxTokens = input.maxTokens ?? DEFAULT_MAX_TOKENS;
  const files = loadTargetFiles(input.paths, input.glob, cwd);
  const rawChars = files.reduce((acc, f) => acc + f.chars, 0);

  if (files.length === 0) {
    const emptyXml = "<answer>Nenhum arquivo legível encontrado para os paths/glob informados.</answer>";
    return { text: emptyXml, stats: emptyStats(emptyXml) };
  }

  const adapters = deps.adapters ?? createDefaultAdapters();
  const breaker = deps.circuitBreaker ?? sharedBreaker;
  const timeoutMs = deps.timeoutMs ?? Number(process.env.OMNI_BULK_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const prompt = buildBulkPrompt(input.question, files);

  let modelOut: BulkModelOutput | null = null;
  let usedProvider = "deterministic-fallback";

  for (const adapter of adapters) {
    if (!adapter.isAvailable() || breaker.isOpen(adapter.name)) continue;
    try {
      modelOut = await adapter.invoke(prompt, AbortSignal.timeout(timeoutMs));
      breaker.recordSuccess(adapter.name);
      usedProvider = adapter.name;
      break;
    } catch {
      breaker.recordFailure(adapter.name);
    }
  }

  const effective = modelOut ?? deterministicFallback(input.question, files);
  const { verified, dropped } = verifyCitations(effective.citations, files);
  const { xml, emittedCitations } = formatBoundedXml(effective.answer, verified, maxTokens);

  return {
    text: xml,
    stats: {
      provider: usedProvider,
      filesRead: files.length,
      rawChars,
      rawTokensEstimate: Math.ceil(rawChars / 4),
      outputChars: xml.length,
      outputTokensEstimate: Math.ceil(xml.length / 4),
      verifiedCitations: emittedCitations,
      droppedCitations: dropped,
    },
  };
}

export const bulkReadTools: MCPToolDefinition[] = [
  {
    name: "bulk_read",
    description:
      "Leitura em massa com modelo barato (Tier 0.5: Ollama local qwen3.5:4b -> Workers AI -> Gemini Flash-Lite, com fallback determinístico). Retorna XML com citações verificadas em disco (<file path=... lines=Lx-Ly> + <answer>) respeitando limite rígido de tokens.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "Pergunta específica sobre os arquivos." },
        paths: {
          type: "array",
          items: { type: "string" },
          description: "Lista de arquivos ou diretórios a inspecionar server-side.",
        },
        glob: { type: "string", description: "Padrão glob opcional (ex: 'src/auth/**/*.ts')." },
        maxTokens: { type: "number", description: "Limite máximo de tokens de saída (default: 2500, max: 8000)." },
      },
      required: ["question"],
    },
    handler: async (args: unknown) => {
      const result = await runBulkRead(args);
      return { content: [{ type: "text" as const, text: result.text }] };
    },
  },
];
