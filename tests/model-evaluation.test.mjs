import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createEvaluationPlan,
  FREE_DAILY_REQUEST_LIMIT,
  FREE_EVALUATION_CANDIDATES,
  runModelEvaluation,
} from "../scripts/model-evaluation.mjs";

test("evaluation plan reports quota usage and restricts attempt budgets", () => {
  const plan = createEvaluationPlan({ includeFreeCandidate: true });
  assert.equal(plan.plannedRows, 14);
  assert.equal(plan.plannedRequests, 14);
  assert.deepEqual(plan.modes.slice(0, 4).map(mode => mode.key), [
    "lumeno-2.0-code",
    "lumeno-2.0-pro",
    "lumeno-2.0-research",
    "auto",
  ]);
  assert.equal(plan.candidateRows, 2);
  assert.throws(
    () => createEvaluationPlan({ maxModelAttempts: 6 }),
    /integer from 1 to 5/,
  );
  assert.throws(
    () => createEvaluationPlan({
      maxModelAttempts: 5,
      cases: Array.from({ length: 3 }, () => ({ category: "code" })),
    }),
    new RegExp(`exceed the default ${FREE_DAILY_REQUEST_LIMIT}-request`),
  );
});

test("free candidate evaluation sends fixed prompt without adding provider IDs to report", async () => {
  const candidate = FREE_EVALUATION_CANDIDATES[0];
  const report = await runModelEvaluation({
    cases: [{ id: "fixed-code", category: "code", prompt: "Fixed test prompt", requiresCode: true }],
    modes: [candidate],
    providerKey: "test-key-not-reported",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
      assert.equal(init.headers.Authorization, "Bearer test-key-not-reported");
      const body = JSON.parse(init.body);
      assert.equal(body.model, candidate.providerModel);
      assert.equal(body.messages[0].content, "Fixed test prompt");
      assert.equal(body.stream, true);
      return new Response(
        'data: {"choices":[{"delta":{"content":"```js\\nconst result = [...new Set(values)].sort((a, b) => a - b);\\n```"}}]}\n\n' +
        "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });

  assert.equal(report.results.length, 1);
  assert.equal(report.results[0].completed, true);
  assert.equal(report.results[0].manualQuality.accuracy, null);
  const reportText = JSON.stringify(report);
  assert.ok(!reportText.includes(candidate.providerModel));
  assert.ok(!reportText.includes("test-key-not-reported"));
  assert.ok(!reportText.includes("const result"));
});

test("evaluation candidate adapter refuses paid model IDs without making a request", async () => {
  let called = false;
  const report = await runModelEvaluation({
    cases: [{ id: "fixed-code", category: "code", prompt: "Fixed test prompt" }],
    modes: [{
      ...FREE_EVALUATION_CANDIDATES[0],
      providerModel: "provider/model",
    }],
    providerKey: "test-key",
    fetchImpl: async () => {
      called = true;
      throw new Error("must not fetch paid or unspecified routes");
    },
  });
  assert.equal(called, false);
  assert.match(report.results[0].failure, /explicitly free/);
});

test("application-mode evaluation caps retries and measures response metadata", async () => {
  let payload;
  const report = await runModelEvaluation({
    endpoint: "https://lumen.example/api/chat",
    cases: [{ id: "fixed-chat", category: "general", prompt: "Fixed prompt" }],
    modes: [{ key: "auto", label: "Auto" }],
    fetchImpl: async (_url, init) => {
      payload = JSON.parse(init.body);
      return new Response(
        '{"message":{"content":"A concise answer."}}\n' +
        '{"done":true,"modelAttempts":1,"fallbackUsed":false,"sources":[],"usage":{"total_tokens":12}}\n',
        { headers: { "Content-Type": "application/x-ndjson" } },
      );
    },
  });
  assert.equal(payload.max_model_attempts, 1);
  assert.equal(report.results[0].completed, true);
  assert.equal(report.results[0].modelAttempts, 1);
  assert.equal(report.results[0].fallbackUsed, false);
});
