import { createServer } from "node:http";
import {
  DEFAULT_MAX_BODY_BYTES,
  TRIAGE_STATUS,
  validateTriageInput,
} from "../triage/index.mjs";
import { BODY_READ_ERROR_CODE, BodyReadError, readJsonBody } from "./body-reader.mjs";

const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
});

function sendJson(response, statusCode, body, extraHeaders = undefined) {
  if (response.writableEnded) {
    return;
  }

  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
    ...extraHeaders,
  });
  response.end(payload);
}

function sendStaticAsset(response, asset) {
  if (response.writableEnded) {
    return;
  }

  response.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": asset.contentType,
    "Cache-Control": "no-cache",
    "Content-Length": asset.content.length,
  });
  response.end(asset.content);
}

function extractPathname(requestUrl) {
  try {
    return new URL(requestUrl ?? "/", "http://127.0.0.1").pathname;
  } catch {
    return "/";
  }
}

export function createRequestHandler({
  triageService,
  staticAssets = new Map(),
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
}) {
  if (!triageService || typeof triageService.triage !== "function") {
    throw new TypeError("createRequestHandler requires a triageService with a triage() method");
  }

  async function handleTriage(request, response) {
    let payload;
    try {
      payload = await readJsonBody(request, { maxBytes: maxBodyBytes });
    } catch (error) {
      if (error instanceof BodyReadError) {
        if (error.code === BODY_READ_ERROR_CODE.PAYLOAD_TOO_LARGE) {
          return sendJson(
            response,
            413,
            { status: TRIAGE_STATUS.PAYLOAD_TOO_LARGE },
            { Connection: "close" },
          );
        }
        return sendJson(response, 400, { status: TRIAGE_STATUS.INVALID_INPUT });
      }
      throw error;
    }

    const inputValidation = validateTriageInput(payload);
    if (!inputValidation.ok) {
      return sendJson(response, 400, { status: TRIAGE_STATUS.INVALID_INPUT });
    }

    const requestAbortController = new AbortController();
    const onResponseClose = () => {
      if (!response.writableEnded) {
        requestAbortController.abort();
      }
    };
    response.on("close", onResponseClose);

    try {
      const result = await triageService.triage(inputValidation.text, {
        signal: requestAbortController.signal,
      });
      return sendJson(response, 200, result);
    } finally {
      response.off("close", onResponseClose);
    }
  }

  return async function requestHandler(request, response) {
    const method = request.method ?? "GET";
    const pathname = extractPathname(request.url);

    if (method === "GET") {
      if (pathname === "/favicon.ico") {
        response.writeHead(204, SECURITY_HEADERS);
        response.end();
        return;
      }

      const asset = staticAssets.get(pathname);
      if (asset) {
        sendStaticAsset(response, asset);
        return;
      }
    }

    if (method !== "POST" || pathname !== "/api/triage") {
      sendJson(response, 404, { status: TRIAGE_STATUS.NOT_FOUND });
      return;
    }

    try {
      await handleTriage(request, response);
    } catch {
      sendJson(response, 500, { status: TRIAGE_STATUS.SERVER_ERROR });
    }
  };
}

export function createHttpServer(options) {
  return createServer(createRequestHandler(options));
}
