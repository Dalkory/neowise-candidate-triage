import test from "node:test";
import assert from "node:assert/strict";
import { parseAndValidateAiResponse, validateTriageInput } from "../src/triage/index.mjs";

test("validateTriageInput accepts non-empty strings and trims surrounding whitespace", () => {
  assert.deepStrictEqual(validateTriageInput({ text: "  Когда доставка? \n" }), {
    ok: true,
    text: "Когда доставка?",
  });
});

test("validateTriageInput rejects missing, empty, whitespace-only, non-string, and non-object inputs", () => {
  const invalidPayloads = [
    undefined,
    null,
    "plain string",
    123,
    true,
    [],
    ["text"],
    {},
    { text: "" },
    { text: "   \t\r\n  " },
    { text: null },
    { text: 42 },
    { text: false },
    { text: ["hello"] },
    { text: { nested: "hello" } },
  ];

  for (const payload of invalidPayloads) {
    const result = validateTriageInput(payload);
    assert.equal(result.ok, false, `Expected invalid payload: ${JSON.stringify(payload)}`);
  }
});

test("parseAndValidateAiResponse accepts allowed topics with non-empty drafts", () => {
  for (const topic of ["delivery", "pricing", "other"]) {
    const raw = JSON.stringify({ topic, draft: "  Спасибо за обращение.  " });
    assert.deepStrictEqual(parseAndValidateAiResponse(raw), {
      ok: true,
      topic,
      draft: "Спасибо за обращение.",
    });
  }
});

test("parseAndValidateAiResponse rejects malformed JSON, invalid shapes, unknown topics, and blank drafts", () => {
  const invalidOutputs = [
    undefined,
    null,
    123,
    { topic: "delivery", draft: "already parsed object" },
    "",
    "model output is not JSON",
    "null",
    "[]",
    '"just a string"',
    JSON.stringify({ topic: "refund", draft: "Valid draft" }),
    JSON.stringify({ topic: "DELIVERY", draft: "Valid draft" }),
    JSON.stringify({ topic: "", draft: "Valid draft" }),
    JSON.stringify({ topic: null, draft: "Valid draft" }),
    JSON.stringify({ draft: "Missing topic" }),
    JSON.stringify({ topic: "delivery", draft: "" }),
    JSON.stringify({ topic: "delivery", draft: "   \t\n " }),
    JSON.stringify({ topic: "delivery", draft: null }),
    JSON.stringify({ topic: "delivery", draft: 100 }),
    JSON.stringify({ topic: "unknown", draft: "   " }),
    JSON.stringify({ topic: "toString", draft: "Valid draft" }),
    JSON.stringify({ topic: "constructor", draft: "Valid draft" }),
    JSON.stringify({ topic: "__proto__", draft: "Valid draft" }),
  ];

  for (const rawOutput of invalidOutputs) {
    const result = parseAndValidateAiResponse(rawOutput);
    assert.equal(result.ok, false, `Expected invalid AI output: ${String(rawOutput)}`);
  }
});
