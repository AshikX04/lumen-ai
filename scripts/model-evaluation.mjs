import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

export const EVALUATION_MODES = [
  { key: "lumeno-2.0-code", label: "Lumeno 2.0 Code" },
  { key: "lumeno-2.0-pro", label: "Lumeno 2.0 Pro" },
  { key: "lumeno-2.0-research", label: "Lumeno 2.0 Research" },
  { key: "auto", label: "Auto" },
];

export const FREE_EVALUATION_CANDIDATES = [
  {
    key: "candidate-nemotron-super-vl",
    label: "Nemotron 3.5 Super VL (free candidate)",
    adapter: "openrouter",
    providerModel: "nvidia/nemotron-3.5-super-vl:free",
    size: "120B total / 12B active",
    categories: ["code", "general"],
  },
];

export const EXCLUDED_PAID_CANDIDATES = [
  { name: "DeepSeek V4.1 Flash", reason: "Requires paid billing; excluded from free candidates and all routes." },
  { name: "Kimi K3.1 Pro", reason: "Paid model; excluded from free candidates and all routes." },
];

export const FREE_DAILY_REQUEST_LIMIT = 50;
export const FREE_REQUESTS_PER_MINUTE_LIMIT = 20;
export const MAX_EVALUATION_MODEL_ATTEMPTS = 5;

export const EVALUATION_CASES = [
  {
    id: "code-deduplicate-sort",
    category: "code",
    prompt: "Write a JavaScript function that removes duplicate integers from an array and returns them in ascending order. Include the function and explain its time complexity.",
    requiresCode: true,
  },
  {
    id: "explain-http-status",
    category: "general",
    prompt: "Explain the difference between HTTP 401 and 403 in plain language and give one practical example of each.",
    expectedTerms: ["401", "403"],
  },
  {
    id: "current-node-lts",
    category: "research",
    prompt: "Find the current Node.js LTS version using live web search. State its version and release line, and cite the source links.",
    requiresSources: true,
  },
];

export function createEvaluationPlan({
  includeFreeCandidate = false,
  maxModelAttempts = 1,
  cases = EVALUATION_CASES,
} = {}) {
  if (!Number.isInteger(maxModelAttempts) || maxModelAttempts < 1 || maxModelAttempts > MAX_EVALUATION_MODEL_ATTEMPTS) {
    throw new Error(`Model attempts must be an integer from 1 to ${MAX_EVALUATION_MODEL_ATTEMPTS}.`);
  }
  const candidates = FREE_EVALUATION_CANDIDATES.filter(candidate => (
    includeFreeCandidate && candidate.adapter === "openrouter"
  ));
  const modes = [...EVALUATION_MODES, ...candidates];
  const rowsFor = eligibleModes => cases.reduce((count, testCase) => (
    count + eligibleModes.filter(mode => !mode.categories || mode.categories.includes(testCase.category)).length
  ), 0);
  const appRows = cases.reduce((count, testCase) => (
    count + EVALUATION_MODES.filter(mode => !mode.categories || mode.categories.includes(testCase.category)).length
  ), 0);
  const plannedRows = rowsFor(modes);
  const candidateRows = plannedRows - appRows;
  const plannedRequests = appRows * maxModelAttempts + candidateRows;
  if (plannedRequests > FREE_DAILY_REQUEST_LIMIT) {
    throw new Error(`This evaluation would exceed the default ${FREE_DAILY_REQUEST_LIMIT}-request daily free quota.`);
  }
  if (plannedRequests > FREE_REQUESTS_PER_MINUTE_LIMIT) {
    throw new Error(`This evaluation would exceed the ${FREE_REQUESTS_PER_MINUTE_LIMIT}-request-per-minute free rate limit.`);
  }
  return { modes, appRows, candidateRows, plannedRows, plannedRequests, maxModelAttempts };
}

const QUALITY_RUBRIC = {
  accuracy: "1-5: factual or technical correctness",
  completeness: "1-5: covers the requested points",
  clarity: "1-5: understandable and well structured",
};

function validateEndpoint(value) {
  const endpoint = new URL(value);
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  if (endpoint.username || endpoint.password || (endpoint.protocol !== "https:" && !localHosts.has(endpoint.hostname))) {
    throw new Error("Use an HTTPS evaluation endpoint, or a localhost URL for local testing.");
  }
  return endpoint;
}

function parseLine(line, state) {
  if (!line.trim()) return;
  const item = JSON.parse(line);
  if (item.error) {
    state.failure = "Chat API reported an error.";
    return;
  }
  state.reply += item.message?.content || "";
  if (item.done && item.usage) state.metadata = item;
}

async function readStream(response) {
  if (!response.body) throw new Error("Missing response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const state = { reply: "", metadata: null, failure: null };
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: !done });
      if (done) buffer += decoder.decode();
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) parseLine(line, state);
      if (done) break;
    }
    if (buffer.trim()) parseLine(buffer, state);
    return state;
  } finally {
    reader.releaseLock();
  }
}

async function readOpenRouterStream(response) {
  if (!response.body) throw new Error("Missing candidate response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const state = { reply: "", done: false, failure: null };
  let buffer = "";
  const consume = block => {
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") {
        state.done = true;
        continue;
      }
      let item;
      try { item = JSON.parse(data); } catch { continue; }
      if (item.error || item.choices?.[0]?.error) {
        state.failure = "Candidate provider reported an error.";
        continue;
      }
      const content = item.choices?.[0]?.delta?.content;
      if (typeof content === "string") state.reply += content;
    }
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: !done });
      if (done) buffer += decoder.decode();
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) consume(block);
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
    return state;
  } finally {
    reader.releaseLock();
  }
}

function sourceChecks(sources, required) {
  const rows = Array.isArray(sources) ? sources : [];
  const hosts = [];
  let validLinks = 0;
  for (const source of rows) {
    try {
      const url = new URL(source.url);
      if (url.protocol !== "https:" || url.username || url.password) continue;
      validLinks += 1;
      hosts.push(url.hostname);
    } catch {}
  }
  return {
    required,
    count: rows.length,
    validHttpsLinks: validLinks,
    hosts: [...new Set(hosts)],
    passed: required ? rows.length > 0 && validLinks === rows.length : null,
  };
}

function qualitySignals(testCase, reply, citations) {
  const nonEmpty = Boolean(reply.trim());
  const codeBlock = !testCase.requiresCode || /```/.test(reply);
  const expectedTerms = (testCase.expectedTerms || []).every(term => reply.toLowerCase().includes(term.toLowerCase()));
  return {
    nonEmpty,
    codeBlock,
    expectedTerms,
    sourceLinks: citations.required ? citations.passed : null,
    objectiveSignalsPass: nonEmpty && codeBlock && expectedTerms && (!citations.required || citations.passed),
  };
}

export async function runModelEvaluation({
  endpoint = "http://localhost:3000/api/chat",
  cases = EVALUATION_CASES,
  modes = EVALUATION_MODES,
  fetchImpl = fetch,
  timeoutMs = 130_000,
  providerKey = process.env.OPENROUTER_API_KEY,
  maxModelAttempts = 1,
} = {}) {
  const target = validateEndpoint(endpoint);
  if (!Number.isInteger(maxModelAttempts) || maxModelAttempts < 1 || maxModelAttempts > MAX_EVALUATION_MODEL_ATTEMPTS) {
    throw new Error(`Model attempts must be an integer from 1 to ${MAX_EVALUATION_MODEL_ATTEMPTS}.`);
  }
  for (const mode of modes) {
    if (mode.adapter && mode.adapter !== "openrouter") {
      throw new Error("Unsupported evaluation candidate adapter.");
    }
  }
  const eligibleRows = cases.map(testCase => modes.filter(mode => !mode.categories || mode.categories.includes(testCase.category)));
  const appRows = eligibleRows.reduce((count, rowModes) => count + rowModes.filter(mode => !mode.adapter).length, 0);
  const candidateRows = eligibleRows.reduce((count, rowModes) => count + rowModes.filter(mode => Boolean(mode.adapter)).length, 0);
  const plannedRequests = appRows * maxModelAttempts + candidateRows;
  if (plannedRequests > FREE_DAILY_REQUEST_LIMIT) {
    throw new Error(`This evaluation would exceed the default ${FREE_DAILY_REQUEST_LIMIT}-request daily free quota.`);
  }
  if (plannedRequests > FREE_REQUESTS_PER_MINUTE_LIMIT) {
    throw new Error(`This evaluation would exceed the ${FREE_REQUESTS_PER_MINUTE_LIMIT}-request-per-minute free rate limit.`);
  }
  const results = [];
  for (const testCase of cases) {
    for (const mode of modes) {
      if (mode.categories && !mode.categories.includes(testCase.category)) continue;
      const started = performance.now();
      let reply = "";
      let metadata = null;
      let failure = null;
      try {
        if (mode.adapter === "openrouter") {
          if (!mode.providerModel?.endsWith(":free")) throw new Error("Only explicitly free candidate models are allowed.");
          if (!providerKey) throw new Error("Set OPENROUTER_API_KEY in this local environment to evaluate free candidates.");
          const response = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${providerKey}` },
            body: JSON.stringify({
              model: mode.providerModel,
              messages: [{ role: "user", content: testCase.prompt }],
              max_tokens: 512,
              temperature: 0.2,
              stream: true,
              stream_options: { include_usage: true },
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const stream = await readOpenRouterStream(response);
          reply = stream.reply;
          metadata = { modelAttempts: 1, fallbackUsed: false, sources: [] };
          failure = stream.failure || (!stream.done || !reply.trim() ? "Incomplete candidate response." : null);
        } else {
          const response = await fetchImpl(target, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: testCase.prompt,
              model: mode.key,
              history: [],
              max_tokens: 512,
              max_model_attempts: maxModelAttempts,
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const stream = await readStream(response);
          reply = stream.reply;
          metadata = stream.metadata;
          failure = stream.failure || (!metadata ? "Incomplete response stream." : null);
        }
      } catch (error) {
        failure = error?.name === "TimeoutError" || error?.name === "AbortError"
          ? `Timed out after ${timeoutMs} ms.`
          : error instanceof Error ? error.message : "Request failed.";
      }

      const citations = sourceChecks(metadata?.sources, Boolean(testCase.requiresSources));
      const signals = qualitySignals(testCase, reply, citations);
      results.push({
        caseId: testCase.id,
        category: testCase.category,
        prompt: testCase.prompt,
        mode: mode.label || mode.key,
        modeKey: mode.key,
        elapsedMs: Math.round(performance.now() - started),
        completed: !failure && Boolean(reply.trim()),
        failure,
        modelAttempts: Number(metadata?.modelAttempts) || null,
        fallbackUsed: metadata?.fallbackUsed === true,
        replyCharacters: reply.length,
        sourceCheck: citations,
        qualitySignals: signals,
        manualQuality: { accuracy: null, completeness: null, clarity: null, notes: "" },
      });
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    endpoint: target.origin,
    privacy: "Fixed prompts only; raw replies and credentials are not included in this report.",
    comparisonCaveat: "Parameter counts are not quality scores; no candidate is claimed to outperform Lumeno 2.0 without benchmark evidence.",
    evaluationCandidates: modes.filter(mode => mode.adapter).map(mode => ({
      name: mode.label,
      size: mode.size,
      access: mode.access || "Free candidate route.",
    })),
    excludedPaidCandidates: EXCLUDED_PAID_CANDIDATES,
    quota: {
      defaultDailyLimit: FREE_DAILY_REQUEST_LIMIT,
      requestsPerMinuteLimit: FREE_REQUESTS_PER_MINUTE_LIMIT,
      plannedRows: results.length,
      plannedRequests,
      maxModelAttemptsPerAppRequest: maxModelAttempts,
      note: "OpenRouter free-model quotas are shared per API key. Check the key dashboard for current usage; fallback attempts also consume requests.",
    },
    manualQualityRubric: QUALITY_RUBRIC,
    results,
  };
}

async function main() {
  const includeCandidate = process.argv.includes("--include-free-candidate");
  const run = process.argv.includes("--run");
  const attemptsOption = process.argv.find(argument => argument.startsWith("--attempts="));
  const maxModelAttempts = attemptsOption ? Number(attemptsOption.slice("--attempts=".length)) : 1;
  const outputIndex = process.argv.indexOf("--output");
  const outputPath = outputIndex >= 0 ? process.argv[outputIndex + 1] : null;
  if (outputIndex >= 0 && (!outputPath || outputPath.startsWith("--"))) {
    throw new Error("Pass a path after --output.");
  }
  const plan = createEvaluationPlan({
    includeFreeCandidate: includeCandidate,
    maxModelAttempts,
  });
  if (!run) {
    console.log(JSON.stringify({
      dryRun: true,
      plannedRows: plan.plannedRows,
      plannedRequests: plan.plannedRequests,
      appRequests: plan.appRows * maxModelAttempts,
      freeCandidateRequests: plan.candidateRows,
      maxModelAttemptsPerAppRequest: plan.maxModelAttempts,
      dailyFreeQuota: FREE_DAILY_REQUEST_LIMIT,
      perMinuteFreeLimit: FREE_REQUESTS_PER_MINUTE_LIMIT,
      evaluationCandidates: plan.modes.filter(mode => mode.adapter).map(mode => ({
        name: mode.label,
        size: mode.size,
        access: mode.access || "Free candidate route.",
      })),
      excludedPaidCandidates: EXCLUDED_PAID_CANDIDATES,
      nextStep: "Dry run makes no requests. Use --run with --include-free-candidate for Nemotron evaluation.",
    }, null, 2));
    return;
  }
  if (includeCandidate && !process.env.OPENROUTER_API_KEY) {
    throw new Error("Set OPENROUTER_API_KEY in your local environment before evaluating the free candidate.");
  }
  const report = await runModelEvaluation({
    endpoint: process.env.LUMEN_EVAL_ENDPOINT || undefined,
    modes: plan.modes,
    providerKey: includeCandidate ? process.env.OPENROUTER_API_KEY : undefined,
    maxModelAttempts: plan.maxModelAttempts,
  });
  if (outputPath) {
    await writeFile(resolve(outputPath), `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`Saved scorecard metrics (without reply text) to ${resolve(outputPath)}.`);
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  if (report.results.some(result => !result.completed || !result.qualitySignals.objectiveSignalsPass)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : "Evaluation failed.");
    process.exitCode = 1;
  });
}
