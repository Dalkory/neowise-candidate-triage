import { DEFAULT_MAX_BODY_BYTES } from "../triage/constants.mjs";

export const BODY_READ_ERROR_CODE = Object.freeze({
  INVALID_JSON: "INVALID_JSON",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
});

export class BodyReadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BodyReadError";
    this.code = code;
  }
}

/**
 * Reads an HTTP request stream with an upper byte bound and parses JSON safely.
 */
export async function readJsonBody(request, { maxBytes = DEFAULT_MAX_BODY_BYTES } = {}) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of request) {
    const bufferChunk = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    totalBytes += bufferChunk.length;
    if (totalBytes > maxBytes) {
      throw new BodyReadError(
        BODY_READ_ERROR_CODE.PAYLOAD_TOO_LARGE,
        `Request body exceeds ${maxBytes} bytes`,
      );
    }
    chunks.push(bufferChunk);
  }

  if (totalBytes === 0) {
    throw new BodyReadError(BODY_READ_ERROR_CODE.INVALID_JSON, "Request body is empty");
  }

  const rawBody = Buffer.concat(chunks, totalBytes).toString("utf8");
  if (rawBody.trim().length === 0) {
    throw new BodyReadError(BODY_READ_ERROR_CODE.INVALID_JSON, "Request body is blank");
  }

  try {
    return JSON.parse(rawBody);
  } catch {
    throw new BodyReadError(BODY_READ_ERROR_CODE.INVALID_JSON, "Malformed JSON payload");
  }
}
