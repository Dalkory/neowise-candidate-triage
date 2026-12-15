import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createTriageServer } from "../server.mjs";

let server;
let baseUrl;

before(async () => {
  server = await createTriageServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
});

async function postTriage(rawBody, headers = { "Content-Type": "application/json" }) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers,
    body: rawBody,
  });
  const body = await response.json();
  return { status: response.status, headers: response.headers, body };
}

test("GET / and static frontend assets are served with expected content types", async () => {
  const indexReply = await fetch(`${baseUrl}/`);
  assert.equal(indexReply.status, 200);
  assert.match(indexReply.headers.get("content-type") ?? "", /text\/html/);
  const html = await indexReply.text();
  assert.match(html, /Входящие заявки/);

  const cssReply = await fetch(`${baseUrl}/assets/styles.css`);
  assert.equal(cssReply.status, 200);
  assert.match(cssReply.headers.get("content-type") ?? "", /text\/css/);

  const stateReply = await fetch(`${baseUrl}/assets/triage-state.mjs`);
  assert.equal(stateReply.status, 200);
  assert.match(stateReply.headers.get("content-type") ?? "", /text\/javascript/);

  const appReply = await fetch(`${baseUrl}/assets/app.mjs`);
  assert.equal(appReply.status, 200);
  assert.match(appReply.headers.get("content-type") ?? "", /text\/javascript/);
});

test("unknown routes, unsupported methods, and path traversal return 404 not_found", async () => {
  const checks = [
    await fetch(`${baseUrl}/unknown`),
    await fetch(`${baseUrl}/api/triage`, { method: "GET" }),
    await fetch(`${baseUrl}/assets/../server.mjs`),
  ];

  for (const response of checks) {
    assert.equal(response.status, 404);
    assert.deepStrictEqual(await response.json(), { status: "not_found" });
  }
});

test("POST /api/triage returns HTTP 400 invalid_input for empty, missing, non-string, or malformed payloads", async () => {
  const invalidBodies = [
    "",
    "   ",
    "{broken json",
    "null",
    "[]",
    '"just a string"',
    "123",
    JSON.stringify({}),
    JSON.stringify({ text: "" }),
    JSON.stringify({ text: "   \t\n  " }),
    JSON.stringify({ text: null }),
    JSON.stringify({ text: 12345 }),
    JSON.stringify({ text: true }),
    JSON.stringify({ text: ["доставка"] }),
    JSON.stringify({ text: { value: "доставка" } }),
  ];

  for (const rawBody of invalidBodies) {
    const { status, body } = await postTriage(rawBody);
    assert.equal(status, 400, `Expected 400 for body: ${rawBody}`);
    assert.deepStrictEqual(body, { status: "invalid_input" });
  }
});

test("POST /api/triage returns HTTP 200 ready for delivery, pricing, and other topics", async () => {
  const cases = [
    { text: "Когда приедет доставка заказа?", expectedTopic: "delivery" },
    { text: "Подскажите стоимость подключения", expectedTopic: "pricing" },
    { text: "Какая цена на годовой план?", expectedTopic: "pricing" },
    { text: "Добрый день, подскажите контакты бухгалтерии", expectedTopic: "other" },
  ];

  for (const { text, expectedTopic } of cases) {
    const { status, body } = await postTriage(JSON.stringify({ text }));
    assert.equal(status, 200);
    assert.deepStrictEqual(body, {
      status: "ready",
      topic: expectedTopic,
      draft: "Спасибо за обращение. Уточним детали заявки.",
    });
  }
});

test("POST /api/triage falls back to manual_review on [error], [bad-json], [bad-topic], [empty-draft]", async () => {
  const faultInputs = [
    "Заявка с ошибкой модели [error]",
    "Заявка с битым JSON [bad-json]",
    "Заявка с неизвестной темой [bad-topic]",
    "Заявка с пустым черновиком [empty-draft]",
    "Комбинированный сбой [bad-topic] [empty-draft]",
  ];

  for (const text of faultInputs) {
    const { status, body } = await postTriage(JSON.stringify({ text }));
    assert.equal(status, 200, `Expected 200 manual_review for: ${text}`);
    assert.deepStrictEqual(body, {
      status: "manual_review",
      topic: null,
      draft: null,
    });
  }
});

test("POST /api/triage aborts [timeout] within the 300ms budget and returns manual_review", async () => {
  const startedAt = performance.now();
  const { status, body } = await postTriage(JSON.stringify({ text: "Срочно по доставке [timeout]" }));
  const elapsedMs = performance.now() - startedAt;

  assert.equal(status, 200);
  assert.deepStrictEqual(body, {
    status: "manual_review",
    topic: null,
    draft: null,
  });
  assert.ok(
    elapsedMs >= 250 && elapsedMs < 850,
    `Expected ~300ms timeout (well below mock 1200ms), got ${elapsedMs.toFixed(1)}ms`,
  );
});

test("POST /api/triage rejects oversized bodies with HTTP 413", async () => {
  const smallLimitServer = await createTriageServer({ maxBodyBytes: 64 });
  await new Promise((resolve) => smallLimitServer.listen(0, "127.0.0.1", resolve));
  const { port } = smallLimitServer.address();

  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "a".repeat(200) }),
    });
    assert.equal(response.status, 413);
    assert.deepStrictEqual(await response.json(), { status: "payload_too_large" });
  } finally {
    smallLimitServer.closeAllConnections?.();
    await new Promise((resolve) => smallLimitServer.close(resolve));
  }
});

test("POST /api/triage aborts classifier when HTTP client disconnects mid-flight", async () => {
  let classifierAborted = false;
  let classifierStartedResolve;
  const classifierStarted = new Promise((resolve) => {
    classifierStartedResolve = resolve;
  });

  const abortTestServer = await createTriageServer({
    timeoutMs: 2_000,
    classifier: (_text, { signal }) =>
      new Promise((_resolve, reject) => {
        classifierStartedResolve();
        signal.addEventListener(
          "abort",
          () => {
            classifierAborted = true;
            reject(new Error("aborted"));
          },
          { once: true },
        );
      }),
  });

  await new Promise((resolve) => abortTestServer.listen(0, "127.0.0.1", resolve));
  const { port } = abortTestServer.address();

  try {
    const clientAbort = new AbortController();
    const requestPromise = fetch(`http://127.0.0.1:${port}/api/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Долгая заявка" }),
      signal: clientAbort.signal,
    }).catch(() => {});

    await classifierStarted;
    clientAbort.abort();
    await requestPromise;

    // Wait briefly for server socket close event to propagate.
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(classifierAborted, true);
  } finally {
    abortTestServer.closeAllConnections?.();
    await new Promise((resolve) => abortTestServer.close(resolve));
  }
});
