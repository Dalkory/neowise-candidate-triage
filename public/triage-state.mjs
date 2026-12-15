export const TOPIC_LABELS = Object.freeze({
  delivery: "Доставка",
  pricing: "Стоимость",
  other: "Прочее",
});

export const UI_STATUS = Object.freeze({
  IDLE: "idle",
  LOADING: "loading",
  READY: "ready",
  MANUAL_REVIEW: "manual_review",
  INVALID_INPUT: "invalid_input",
});

export const MESSAGES = Object.freeze({
  EMPTY_INPUT: "Введите текст заявки — пустое сообщение разобрать нельзя.",
  MANUAL_REVIEW_TITLE: "Требуется ручной разбор",
  MANUAL_REVIEW_BODY:
    "AI-помощник не вернул корректный ответ вовремя. Предыдущий черновик очищен — разберите заявку и ответьте клиенту вручную.",
  NETWORK_ERROR_TITLE: "Сервис разбора недоступен",
  NETWORK_ERROR_BODY:
    "Не удалось получить ответ от API. Предыдущий черновик очищен — повторите попытку позже или разберите заявку вручную.",
});

export const INITIAL_STATE = Object.freeze({
  status: UI_STATUS.IDLE,
  topic: null,
  topicLabel: null,
  draft: null,
  noticeTitle: "",
  noticeMessage: "",
  validationError: "",
});

function createClearedState(overrides) {
  return Object.freeze({
    status: UI_STATUS.IDLE,
    topic: null,
    topicLabel: null,
    draft: null,
    noticeTitle: "",
    noticeMessage: "",
    validationError: "",
    ...overrides,
  });
}

function isValidReadyBody(body) {
  return (
    typeof body === "object" &&
    body !== null &&
    body.status === "ready" &&
    typeof body.topic === "string" &&
    Object.hasOwn(TOPIC_LABELS, body.topic) &&
    typeof body.draft === "string" &&
    body.draft.trim().length > 0
  );
}

/**
 * Pure mapper from HTTP status + JSON body to the UI view state.
 * Always clears previous topic/draft on invalid_input, manual_review, or malformed payloads.
 */
export function mapApiResponseToState(httpStatus, body) {
  if (httpStatus === 400 && body?.status === "invalid_input") {
    return createClearedState({
      status: UI_STATUS.INVALID_INPUT,
      validationError: MESSAGES.EMPTY_INPUT,
    });
  }

  if (httpStatus === 200 && isValidReadyBody(body)) {
    return createClearedState({
      status: UI_STATUS.READY,
      topic: body.topic,
      topicLabel: TOPIC_LABELS[body.topic],
      draft: body.draft.trim(),
    });
  }

  return createClearedState({
    status: UI_STATUS.MANUAL_REVIEW,
    noticeTitle: MESSAGES.MANUAL_REVIEW_TITLE,
    noticeMessage: MESSAGES.MANUAL_REVIEW_BODY,
  });
}

/**
 * State controller with monotonic request sequence tracking + AbortController
 * so out-of-order responses from older requests never overwrite fresher results.
 */
export function createTriageController({ requestTriage, onStateChange } = {}) {
  if (typeof requestTriage !== "function") {
    throw new TypeError("createTriageController requires a requestTriage function");
  }

  let state = INITIAL_STATE;
  let latestRequestId = 0;
  let activeAbortController = null;

  function emit(nextState) {
    state = nextState;
    if (typeof onStateChange === "function") {
      onStateChange(state);
    }
    return state;
  }

  function cancelActiveRequest() {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
  }

  return {
    getState() {
      return state;
    },

    reset() {
      latestRequestId += 1;
      cancelActiveRequest();
      return emit(INITIAL_STATE);
    },

    async submit(rawText) {
      const normalizedText = typeof rawText === "string" ? rawText.trim() : "";
      if (normalizedText.length === 0) {
        latestRequestId += 1;
        cancelActiveRequest();
        return emit(
          createClearedState({
            status: UI_STATUS.INVALID_INPUT,
            validationError: MESSAGES.EMPTY_INPUT,
          }),
        );
      }

      const requestId = ++latestRequestId;
      cancelActiveRequest();

      const abortController = new AbortController();
      activeAbortController = abortController;

      emit(createClearedState({ status: UI_STATUS.LOADING }));

      try {
        const response = await requestTriage(normalizedText, {
          signal: abortController.signal,
        });

        if (requestId !== latestRequestId) {
          return state;
        }

        if (activeAbortController === abortController) {
          activeAbortController = null;
        }

        return emit(mapApiResponseToState(response?.status ?? 0, response?.body ?? null));
      } catch {
        if (requestId !== latestRequestId) {
          return state;
        }

        if (activeAbortController === abortController) {
          activeAbortController = null;
        }

        return emit(
          createClearedState({
            status: UI_STATUS.MANUAL_REVIEW,
            noticeTitle: MESSAGES.NETWORK_ERROR_TITLE,
            noticeMessage: MESSAGES.NETWORK_ERROR_BODY,
          }),
        );
      }
    },
  };
}
