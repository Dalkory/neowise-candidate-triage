import test from "node:test";
import assert from "node:assert/strict";
import {
  createTriageController,
  mapApiResponseToState,
  UI_STATUS,
} from "../public/triage-state.mjs";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("clears previous topic and draft when subsequent request ends in manual_review", async () => {
  const responses = [
    {
      status: 200,
      body: {
        status: "ready",
        topic: "delivery",
        draft: "Спасибо за обращение. Уточним детали заявки.",
      },
    },
    {
      status: 200,
      body: {
        status: "manual_review",
        topic: null,
        draft: null,
      },
    },
  ];

  const states = [];
  const controller = createTriageController({
    requestTriage: async () => responses.shift(),
    onStateChange: (state) => states.push(state),
  });

  const readyState = await controller.submit("Когда приедет доставка?");
  assert.equal(readyState.status, UI_STATUS.READY);
  assert.equal(readyState.topic, "delivery");
  assert.equal(readyState.topicLabel, "Доставка");
  assert.equal(readyState.draft, "Спасибо за обращение. Уточним детали заявки.");

  const manualState = await controller.submit("Заявка [timeout]");
  assert.equal(manualState.status, UI_STATUS.MANUAL_REVIEW);
  assert.equal(manualState.topic, null);
  assert.equal(manualState.topicLabel, null);
  assert.equal(manualState.draft, null);
  assert.ok(manualState.noticeTitle.length > 0);
  assert.ok(manualState.noticeMessage.length > 0);

  // Also verifies intermediate loading state already cleared the stale draft.
  const loadingBeforeManual = states.at(-2);
  assert.equal(loadingBeforeManual.status, UI_STATUS.LOADING);
  assert.equal(loadingBeforeManual.draft, null);
  assert.equal(loadingBeforeManual.topic, null);
});

test("keeps fresher result when two requests resolve out of order", async () => {
  const firstDeferred = createDeferred();
  const secondDeferred = createDeferred();
  const signals = [];

  let callIndex = 0;
  const controller = createTriageController({
    requestTriage: (_text, { signal }) => {
      signals.push(signal);
      callIndex += 1;
      return callIndex === 1 ? firstDeferred.promise : secondDeferred.promise;
    },
  });

  const firstSubmission = controller.submit("Первая медленная заявка про доставку");
  const secondSubmission = controller.submit("Вторая быстрая заявка про стоимость");

  assert.equal(signals[0].aborted, true, "First in-flight request signal should be aborted");
  assert.equal(signals[1].aborted, false, "Second request signal should remain active");

  // Newer request resolves FIRST.
  secondDeferred.resolve({
    status: 200,
    body: { status: "ready", topic: "pricing", draft: "Актуальный черновик по стоимости." },
  });
  await secondSubmission;

  assert.equal(controller.getState().status, UI_STATUS.READY);
  assert.equal(controller.getState().topic, "pricing");
  assert.equal(controller.getState().draft, "Актуальный черновик по стоимости.");

  // Older request resolves LATER (even if transport ignored abort).
  firstDeferred.resolve({
    status: 200,
    body: { status: "ready", topic: "delivery", draft: "Устаревший черновик по доставке." },
  });
  await firstSubmission;

  assert.equal(controller.getState().status, UI_STATUS.READY);
  assert.equal(controller.getState().topic, "pricing");
  assert.equal(controller.getState().draft, "Актуальный черновик по стоимости.");
});

test("ignores late failure from superseded request after newer request succeeded", async () => {
  const firstDeferred = createDeferred();
  const secondDeferred = createDeferred();
  let callIndex = 0;

  const controller = createTriageController({
    requestTriage: () => {
      callIndex += 1;
      return callIndex === 1 ? firstDeferred.promise : secondDeferred.promise;
    },
  });

  const firstSubmission = controller.submit("Запрос 1");
  const secondSubmission = controller.submit("Запрос 2");

  secondDeferred.resolve({
    status: 200,
    body: { status: "ready", topic: "other", draft: "Свежий черновик." },
  });
  await secondSubmission;

  firstDeferred.reject(new Error("aborted network error"));
  await firstSubmission;

  assert.equal(controller.getState().status, UI_STATUS.READY);
  assert.equal(controller.getState().topic, "other");
  assert.equal(controller.getState().draft, "Свежий черновик.");
});

test("clears previous draft and avoids API call on empty or whitespace input", async () => {
  let fetchCount = 0;
  const controller = createTriageController({
    requestTriage: async () => {
      fetchCount += 1;
      return {
        status: 200,
        body: { status: "ready", topic: "other", draft: "Черновик" },
      };
    },
  });

  await controller.submit("Непустая заявка");
  assert.equal(fetchCount, 1);
  assert.equal(controller.getState().draft, "Черновик");

  const invalidState = await controller.submit("   \n\t  ");
  assert.equal(fetchCount, 1);
  assert.equal(invalidState.status, UI_STATUS.INVALID_INPUT);
  assert.equal(invalidState.draft, null);
  assert.equal(invalidState.topic, null);
  assert.ok(invalidState.validationError.length > 0);
});

test("falls back to manual_review and clears draft on network failure or unexpected API response", async () => {
  const controller = createTriageController({
    requestTriage: async (text) => {
      if (text === "ok") {
        return { status: 200, body: { status: "ready", topic: "delivery", draft: "Черновик" } };
      }
      throw new TypeError("Failed to fetch");
    },
  });

  await controller.submit("ok");
  assert.equal(controller.getState().draft, "Черновик");

  const failedState = await controller.submit("offline");
  assert.equal(failedState.status, UI_STATUS.MANUAL_REVIEW);
  assert.equal(failedState.draft, null);
  assert.equal(failedState.topic, null);
  assert.ok(failedState.noticeMessage.length > 0);

  // Defensive client-side validation on malformed API responses.
  const malformed = mapApiResponseToState(200, {
    status: "ready",
    topic: "unknown_topic",
    draft: "   ",
  });
  assert.equal(malformed.status, UI_STATUS.MANUAL_REVIEW);
  assert.equal(malformed.topic, null);
  assert.equal(malformed.draft, null);

  const serverInvalid = mapApiResponseToState(400, { status: "invalid_input" });
  assert.equal(serverInvalid.status, UI_STATUS.INVALID_INPUT);
  assert.equal(serverInvalid.draft, null);

  const protoTopic = mapApiResponseToState(200, {
    status: "ready",
    topic: "toString",
    draft: "Valid draft",
  });
  assert.equal(protoTopic.status, UI_STATUS.MANUAL_REVIEW);
  assert.equal(protoTopic.draft, null);
});

test("reset cancels in-flight request and ignores its late response", async () => {
  const deferred = createDeferred();
  let capturedSignal = null;

  const controller = createTriageController({
    requestTriage: (_text, { signal }) => {
      capturedSignal = signal;
      return deferred.promise;
    },
  });

  const pending = controller.submit("Заявка про доставку");
  controller.reset();

  assert.equal(capturedSignal.aborted, true);
  assert.equal(controller.getState().status, UI_STATUS.IDLE);
  assert.equal(controller.getState().draft, null);

  deferred.resolve({
    status: 200,
    body: { status: "ready", topic: "delivery", draft: "Поздний черновик" },
  });
  await pending;

  assert.equal(controller.getState().status, UI_STATUS.IDLE);
  assert.equal(controller.getState().draft, null);
});
