import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runSurgicalGrep } from "../mcp-template/dist/tools/surgical-grep.js";
import { decisionTools } from "../mcp-template/dist/tools/decision-tools.js";

function withTempWorkspace(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-grep-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("surgical_grep uses rg --json, returns all matches per file, and ranks by hit density", () => {
  withTempWorkspace(
    {
      "src/low.ts": "const a = 1;\nconst tenant_id = 't1';\nconst b = 2;\n",
      "src/high.ts": "const tenant_id = 'a';\nconsole.log(tenant_id);\nreturn tenant_id;\n",
    },
    (dir) => {
      const out = runSurgicalGrep({ query: "tenant_id", targetDir: "src", contextLines: 1 }, { cwd: dir });
      assert.match(out, /\[SURGICAL-GREP:rg\] 4 hit\(s\) em 2 arquivo\(s\)/);
      const highIdx = out.indexOf("src/high.ts");
      const lowIdx = out.indexOf("src/low.ts");
      assert.ok(highIdx !== -1 && lowIdx !== -1 && highIdx < lowIdx, "high-hit file must rank before low-hit file");
      assert.match(out, /\(3 hits\)/);
    }
  );
});

test("surgical_grep falls back to pure-JS search when rg is unavailable and enforces maxBytes", () => {
  withTempWorkspace(
    {
      "src/a.ts": Array.from({ length: 20 }, (_, i) => `const matchToken_${i} = "needle";`).join("\n"),
      "src/b.ts": "const single = 'needle';\n",
    },
    (dir) => {
      const fakeMissingRg = () => ({ error: new Error("ENOENT"), status: null, stdout: "", stderr: "" });
      const out = runSurgicalGrep(
        { query: "needle", targetDir: "src", maxBytes: 700, contextLines: 0 },
        { cwd: dir, spawn: fakeMissingRg }
      );
      assert.match(out, /\[SURGICAL-GREP:js-fallback\]/);
      assert.match(out, /src\/a\.ts/);
      assert.match(out, /truncado|truncated/i);
    }
  );
});

test("decisionTools exposes both surgical_grep and jev_grep alias", () => {
  const names = decisionTools.map((t) => t.name);
  assert.ok(names.includes("surgical_grep"), "surgical_grep must be registered");
  assert.ok(names.includes("jev_grep"), "jev_grep alias must be registered");
});
