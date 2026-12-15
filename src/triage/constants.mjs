export const ALLOWED_TOPICS = Object.freeze(new Set(["delivery", "pricing", "other"]));

export const TRIAGE_STATUS = Object.freeze({
  READY: "ready",
  MANUAL_REVIEW: "manual_review",
  INVALID_INPUT: "invalid_input",
  NOT_FOUND: "not_found",
  PAYLOAD_TOO_LARGE: "payload_too_large",
  SERVER_ERROR: "server_error",
});

export const DEFAULT_AI_TIMEOUT_MS = 300;
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024;
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3000;

export const MANUAL_REVIEW_RESULT = Object.freeze({
  status: TRIAGE_STATUS.MANUAL_REVIEW,
  topic: null,
  draft: null,
});
