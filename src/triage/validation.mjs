import { ALLOWED_TOPICS } from "./constants.mjs";

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates incoming POST /api/triage JSON payload.
 * Requires a plain object with a non-empty string `text` field.
 */
export function validateTriageInput(payload) {
  if (!isPlainObject(payload)) {
    return { ok: false, reason: "payload_not_object" };
  }

  if (typeof payload.text !== "string") {
    return { ok: false, reason: "text_not_string" };
  }

  const normalizedText = payload.text.trim();
  if (normalizedText.length === 0) {
    return { ok: false, reason: "text_empty" };
  }

  return { ok: true, text: normalizedText };
}

/**
 * Parses and strictly validates raw string output returned by the AI classifier.
 * Accepts only JSON objects with an allowed `topic` and a non-empty string `draft`.
 */
export function parseAndValidateAiResponse(rawOutput) {
  if (typeof rawOutput !== "string") {
    return { ok: false, reason: "output_not_string" };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawOutput);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, reason: "invalid_shape" };
  }

  if (typeof parsed.topic !== "string" || !ALLOWED_TOPICS.has(parsed.topic)) {
    return { ok: false, reason: "invalid_topic" };
  }

  if (typeof parsed.draft !== "string") {
    return { ok: false, reason: "draft_not_string" };
  }

  const normalizedDraft = parsed.draft.trim();
  if (normalizedDraft.length === 0) {
    return { ok: false, reason: "empty_draft" };
  }

  return {
    ok: true,
    topic: parsed.topic,
    draft: normalizedDraft,
  };
}
