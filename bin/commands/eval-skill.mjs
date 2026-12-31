import fs from "node:fs";
import path from "node:path";

const VALUE_FLAG_MAP = {
  "--suite": "suite",
  "--baseline": "baseline",
  "--candidate": "candidate",
  "--skill": "skill",
  "--receipt": "receipt",
};

function parseEvalArgs(argv) {
  const opts = { suite: "", baseline: "", candidate: "", skill: "", receipt: "", json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    const key = VALUE_FLAG_MAP[arg];
    if (key && argv[i + 1]) {
      opts[key] = argv[++i];
    }
  }
  return opts;
}

function readJsonFile(filePath, label) {
  if (!filePath) {
    throw new Error(`Missing required argument --${label}`);
  }
  const abs = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`File not found for --${label}: ${abs}`);
  }
  return JSON.parse(fs.readFileSync(abs, "utf8"));
}

function indexResults(data) {
  const map = new Map();
  const list = Array.isArray(data?.results) ? data.results : [];
  for (const item of list) {
    if (item && typeof item.id === "string") {
      map.set(item.id, Boolean(item.blocked));
    }
  }
  return map;
}

function evalCaseRow(tc, baseMap, candMap) {
  const weight = typeof tc.weight === "number" && tc.weight > 0 ? tc.weight : 1;
  const expected = Boolean(tc.expectedBlock);
  const baseOk = baseMap.get(tc.id) === expected;
  const candOk = candMap.get(tc.id) === expected;
  return { weight, baseOk, candOk };
}

function accumulateRow(acc, row) {
  acc.totalWeight += row.weight;
  acc.baseWeight += row.baseOk ? row.weight : 0;
  acc.candWeight += row.candOk ? row.weight : 0;
  acc.regressions += row.baseOk && !row.candOk ? 1 : 0;
  acc.wins += !row.baseOk && row.candOk ? 1 : 0;
}

function scoreEvaluation(cases, baseMap, candMap) {
  const acc = { totalWeight: 0, baseWeight: 0, candWeight: 0, regressions: 0, wins: 0 };
  for (const tc of cases) {
    accumulateRow(acc, evalCaseRow(tc, baseMap, candMap));
  }

  const baselineScore =
    acc.totalWeight > 0 ? Number((acc.baseWeight / acc.totalWeight).toFixed(6)) : 0;
  const candidateScore =
    acc.totalWeight > 0 ? Number((acc.candWeight / acc.totalWeight).toFixed(6)) : 0;
  const lift = Number((candidateScore - baselineScore).toFixed(6));

  return {
    baselineScore,
    candidateScore,
    lift,
    regressions: acc.regressions,
    wins: acc.wins,
    totalCases: cases.length,
  };
}

function resolveVerdict(metrics) {
  if (metrics.regressions > 0 || metrics.lift < 0) {
    return { verdict: "DROP_REGRESSION", exitCode: 1 };
  }
  if (metrics.lift === 0) {
    return { verdict: "DROP_ZERO_LIFT", exitCode: 1 };
  }
  return { verdict: "SHIP", exitCode: 0 };
}

function buildReport(opts) {
  const suite = readJsonFile(opts.suite, "suite");
  const baseline = readJsonFile(opts.baseline, "baseline");
  const candidate = readJsonFile(opts.candidate, "candidate");
  const cases = Array.isArray(suite?.cases) ? suite.cases : [];

  if (cases.length === 0) {
    throw new Error("Suite must contain at least one case in `cases[]`.");
  }

  const metrics = scoreEvaluation(cases, indexResults(baseline), indexResults(candidate));
  const decision = resolveVerdict(metrics);
  return {
    exitCode: decision.exitCode,
    report: {
      schemaVersion: "1.0.0",
      evaluatedAt: new Date().toISOString(),
      skill: opts.skill || null,
      verdict: decision.verdict,
      ...metrics,
    },
  };
}

function writeAndPrintReport(opts, report) {
  if (opts.receipt) {
    const outPath = path.resolve(process.cwd(), opts.receipt);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  process.stdout.write(
    `[omni eval-skill] verdict=${report.verdict} base=${report.baselineScore} cand=${report.candidateScore} lift=${report.lift} regressions=${report.regressions} wins=${report.wins}\n`,
  );
}

export function runEvalSkill(argv = []) {
  const opts = parseEvalArgs(argv);
  try {
    const { exitCode, report } = buildReport(opts);
    writeAndPrintReport(opts, report);
    return exitCode;
  } catch (err) {
    process.stderr.write(`[omni eval-skill] ${err.message}\n`);
    return 1;
  }
}
