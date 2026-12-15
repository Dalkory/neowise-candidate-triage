import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createTriageService } from "../src/triage/index.mjs";

test("createTriageService returns ready payload when classifier returns valid JSON and strips extra fields", async () => {
  const service = createTriageService({
    classifier: async () =>
      JSON.stringify({
        topic: "pricing",
        draft: "  Уточним тариф и ответим.  ",
        confidence: 0.99,
        internalDebug: "should not leak",
      }),
    timeoutMs: 300,
  });

  const result = await service.triage("Сколько стоит?");
  assert.deepStrictEqual(result, {
    status: "ready",
    topic: "pricing",
    draft: "Уточним тариф и ответим.",
  });
});

test("createTriageService falls back to manual_review on synchronous throw and rejected promise", async () => {
  const syncThrowingService = createTriageService({
    classifier: () => {
      throw new Error("sync crash");
    },
  });
  assert.deepStrictEqual(await syncThrowingService.triage("test"), {
    status: "manual_review",
    topic: null,
    draft: null,
  });

  const asyncRejectingService = createTriageService({
    classifier: async () => {
      throw new Error("async crash");
    },
  });
  assert.deepStrictEqual(await asyncRejectingService.triage("test"), {
    status: "manual_review",
    topic: null,
    draft: null,
  });
});

test("createTriageService aborts classifier signal and enforces timeout limit", async () => {
  let observedSignal = null;
  const service = createTriageService({
    timeoutMs: 60,
    classifier: async (_text, { signal }) => {
      observedSignal = signal;
      await delay(500, undefined, { signal });
      return JSON.stringify({ topic: "other", draft: "too late" });
    },
  });

  const startedAt = performance.now();
  const result = await service.triage("slow request");
  const elapsedMs = performance.now() - startedAt;

  assert.deepStrictEqual(result, {
    status: "manual_review",
    topic: null,
    draft: null,
  });
  assert.equal(observedSignal?.aborted, true);
  assert.ok(elapsedMs < 300, `Expected timeout well under 300ms, got ${elapsedMs.toFixed(1)}ms`);
});

test("createTriageService enforces timeout even when classifier ignores AbortSignal", async () => {
  let lateTimer;
  const service = createTriageService({
    timeoutMs: 50,
    classifier: () =>
      new Promise((_, reject) => {
        lateTimer = setTimeout(() => reject(new Error("late failure after timeout")), 150);
        lateTimer.unref();
      }),
  });

  const startedAt = performance.now();
  const result = await service.triage("uncooperative classifier");
  const elapsedMs = performance.now() - startedAt;

  assert.deepStrictEqual(result, {
    status: "manual_review",
    topic: null,
    draft: null,
  });
  assert.ok(elapsedMs < 200, `Expected hard timeout under 200ms, got ${elapsedMs.toFixed(1)}ms`);
  clearTimeout(lateTimer);
});

test("createTriageService respects pre-aborted external signal without invoking classifier", async () => {
  let invoked = false;
  const service = createTriageService({
    classifier: async () => {
      invoked = true;
      return JSON.stringify({ topic: "other", draft: "unused" });
    },
  });

  const controller = new AbortController();
  controller.abort(new Error("client disconnected"));

  const result = await service.triage("hello", { signal: controller.signal });
  assert.deepStrictEqual(result, {
    status: "manual_review",
    topic: null,
    draft: null,
  });
  assert.equal(invoked, false);
});

test("createTriageService validates constructor arguments", () => {
  assert.throws(() => createTriageService({}), TypeError);
  assert.throws(() => createTriageService({ classifier: () => "", timeoutMs: 0 }), RangeError);
  assert.throws(() => createTriageService({ classifier: () => "", timeoutMs: -10 }), RangeError);
});
