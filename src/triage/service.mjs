import { DEFAULT_AI_TIMEOUT_MS, MANUAL_REVIEW_RESULT, TRIAGE_STATUS } from "./constants.mjs";
import { parseAndValidateAiResponse } from "./validation.mjs";

function createTimeoutError(timeoutMs) {
  const error = new Error(`AI classifier timed out after ${timeoutMs}ms`);
  error.name = "TimeoutError";
  return error;
}

function createAbortError(reason) {
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error("Operation aborted");
  error.name = "AbortError";
  return error;
}

/**
 * Invokes classifier with a hard timeout and cooperative cancellation.
 * Both passes AbortSignal to the classifier and races against a timer so even
 * a classifier that ignores `signal` cannot stall the request past `timeoutMs`.
 */
async function invokeWithTimeout(classifier, text, timeoutMs, externalSignal) {
  if (externalSignal?.aborted) {
    throw createAbortError(externalSignal.reason);
  }

  const controller = new AbortController();
  let timeoutId;
  let onExternalAbort;

  const classificationPromise = Promise.resolve().then(() =>
    classifier(text, { signal: controller.signal }),
  );
  // Prevent late unhandled rejections if the race settles by timeout/abort first.
  classificationPromise.catch(() => {});

  const deadlinePromise = new Promise((_, reject) => {
    onExternalAbort = () => {
      const abortError = createAbortError(externalSignal?.reason);
      controller.abort(abortError);
      reject(abortError);
    };

    if (externalSignal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    timeoutId = setTimeout(() => {
      const timeoutError = createTimeoutError(timeoutMs);
      controller.abort(timeoutError);
      reject(timeoutError);
    }, timeoutMs);
  });

  try {
    return await Promise.race([classificationPromise, deadlinePromise]);
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export function createTriageService({ classifier, timeoutMs = DEFAULT_AI_TIMEOUT_MS } = {}) {
  if (typeof classifier !== "function") {
    throw new TypeError("createTriageService requires a classifier function");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive finite number");
  }

  return {
    async triage(text, { signal } = {}) {
      try {
        const rawOutput = await invokeWithTimeout(classifier, text, timeoutMs, signal);
        const validated = parseAndValidateAiResponse(rawOutput);
        if (!validated.ok) {
          return { ...MANUAL_REVIEW_RESULT };
        }

        return {
          status: TRIAGE_STATUS.READY,
          topic: validated.topic,
          draft: validated.draft,
        };
      } catch {
        return { ...MANUAL_REVIEW_RESULT };
      }
    },
  };
}
