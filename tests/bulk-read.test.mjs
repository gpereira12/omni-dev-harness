import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runBulkRead } from "../mcp-template/dist/tools/bulk-read-tools.js";
import { ProviderCircuitBreaker } from "../mcp-template/dist/tools/bulk-read-providers.js";

async function withTempWorkspace(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-bulk-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("bulk_read validates input with Zod (requires question and paths or glob)", async () => {
  const res = await runBulkRead({ question: "Where is auth?" });
  assert.match(res.text, /Erro de validação/);
  assert.equal(res.stats.filesRead, 0);
});

test("bulk_read verifies citations against disk and drops unverifiable/hallucinated ones", async () => {
  await withTempWorkspace(
    {
      "src/auth.ts": [
        "export function verifyToken(token: string): boolean {",
        "  if (!token) return false;",
        "  return token.startsWith('valid_');",
        "}",
      ].join("\n"),
    },
    async (dir) => {
      const fakeAdapter = {
        name: "fake-ollama",
        isAvailable: () => true,
        invoke: async () => ({
          answer: "verifyToken checks that the token starts with valid_.",
          citations: [
            { path: "src/auth.ts", startLine: 1, endLine: 4 },
            { path: "src/ghost.ts", startLine: 1, endLine: 3 },
            { path: "src/auth.ts", startLine: 1, endLine: 99 },
          ],
        }),
      };

      const { text, stats } = await runBulkRead(
        { question: "How does verifyToken work?", paths: ["src/auth.ts"] },
        { cwd: dir, adapters: [fakeAdapter], circuitBreaker: new ProviderCircuitBreaker() }
      );

      assert.equal(stats.provider, "fake-ollama");
      assert.equal(stats.verifiedCitations, 1);
      assert.equal(stats.droppedCitations, 2);
      assert.match(text, /<file path="src\/auth\.ts" lines="L1-L4">/);
      assert.match(text, /return token\.startsWith\('valid_'\);/);
      assert.doesNotMatch(text, /ghost\.ts/);
      assert.match(text, /<answer>verifyToken checks that the token starts with valid_\.<\/answer>/);
    }
  );
});

test("bulk_read routes through providers in order and opens circuit breaker on repeated failures", async () => {
  await withTempWorkspace({ "src/a.ts": "export const answer = 42;\n" }, async (dir) => {
    const calls = [];
    const breaker = new ProviderCircuitBreaker({ threshold: 2, cooldownMs: 60_000 });
    const failingPrimary = {
      name: "ollama:qwen3.5:4b",
      isAvailable: () => true,
      invoke: async () => {
        calls.push("primary");
        throw new Error("connection refused");
      },
    };
    const healthySecondary = {
      name: "workers-ai:llama",
      isAvailable: () => true,
      invoke: async () => {
        calls.push("secondary");
        return {
          answer: "answer is 42",
          citations: [{ path: "src/a.ts", startLine: 1, endLine: 1 }],
        };
      },
    };

    const opts = { cwd: dir, adapters: [failingPrimary, healthySecondary], circuitBreaker: breaker };
    const r1 = await runBulkRead({ question: "What is answer?", paths: ["src/a.ts"] }, opts);
    const r2 = await runBulkRead({ question: "What is answer?", paths: ["src/a.ts"] }, opts);
    const r3 = await runBulkRead({ question: "What is answer?", paths: ["src/a.ts"] }, opts);

    assert.equal(r1.stats.provider, "workers-ai:llama");
    assert.equal(r2.stats.provider, "workers-ai:llama");
    assert.equal(r3.stats.provider, "workers-ai:llama");
    // 3rd call must skip failingPrimary because circuit opened after 2 failures
    assert.deepEqual(calls, ["primary", "secondary", "primary", "secondary", "secondary"]);
  });
});

test("bulk_read enforces hard maxTokens cap on emitted XML", async () => {
  const bigFile = Array.from({ length: 120 }, (_, i) => `export const line_${i + 1} = "${"x".repeat(60)}";`).join("\n");
  await withTempWorkspace({ "src/big.ts": bigFile }, async (dir) => {
    const fakeAdapter = {
      name: "fake-local",
      isAvailable: () => true,
      invoke: async () => ({
        answer: "Long answer ".repeat(50),
        citations: [{ path: "src/big.ts", startLine: 1, endLine: 120 }],
      }),
    };

    const { text, stats } = await runBulkRead(
      { question: "Summarize big.ts", paths: ["src/big.ts"], maxTokens: 200 },
      { cwd: dir, adapters: [fakeAdapter], circuitBreaker: new ProviderCircuitBreaker() }
    );

    assert.ok(stats.outputTokensEstimate <= 205, `expected <= 205 tokens, got ${stats.outputTokensEstimate}`);
    assert.match(text, /<answer>/);
    assert.match(text, /<file path="src\/big\.ts" lines="L1-L\d+">/);
  });
});

test("bulk_read falls back to deterministic ripgrep-ranked snippets when all models fail", async () => {
  await withTempWorkspace(
    {
      "src/billing.ts": "export function computeInvoiceTax(amount: number) {\n  return amount * 0.15;\n}\n",
      "src/other.ts": "export const noop = true;\n",
    },
    async (dir) => {
      const deadAdapter = {
        name: "dead-ollama",
        isAvailable: () => true,
        invoke: async () => {
          throw new Error("ECONNREFUSED");
        },
      };

      const { text, stats } = await runBulkRead(
        { question: "How does computeInvoiceTax calculate tax?", glob: "src/**/*.ts" },
        { cwd: dir, adapters: [deadAdapter], circuitBreaker: new ProviderCircuitBreaker() }
      );

      assert.equal(stats.provider, "deterministic-fallback");
      assert.equal(stats.verifiedCitations, 1);
      assert.match(text, /<file path="src\/billing\.ts" lines="L1-L4">/);
      assert.match(text, /computeInvoiceTax/);
      assert.match(text, /deterministic-fallback:rg/);
    }
  );
});
