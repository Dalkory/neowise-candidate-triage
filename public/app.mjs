import { createTriageController, UI_STATUS } from "./triage-state.mjs";

const form = document.querySelector("#triage-form");
const messageInput = document.querySelector("#message");
const submitButton = document.querySelector("#submit-btn");
const clearButton = document.querySelector("#clear-btn");
const inputErrorEl = document.querySelector("#input-error");

const resultSection = document.querySelector("#result-panel");
const statusBadgeEl = document.querySelector("#status-badge");
const idleViewEl = document.querySelector("#state-idle");
const loadingViewEl = document.querySelector("#state-loading");
const readyViewEl = document.querySelector("#state-ready");
const manualViewEl = document.querySelector("#state-manual");

const topicLabelEl = document.querySelector("#topic-label");
const topicCodeEl = document.querySelector("#topic-code");
const draftTextEl = document.querySelector("#draft-text");
const copyButton = document.querySelector("#copy-draft-btn");

const manualTitleEl = document.querySelector("#manual-title");
const manualMessageEl = document.querySelector("#manual-message");
const presetButtons = document.querySelectorAll("[data-preset]");

let copyFeedbackTimer = null;

async function postTriage(text, { signal }) {
  const response = await fetch("/api/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal,
  });

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  return { status: response.status, body };
}

function resetCopyFeedback() {
  if (copyFeedbackTimer !== null) {
    clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = null;
  }
  copyButton.textContent = "Скопировать черновик";
  copyButton.dataset.copied = "false";
}

function setStatusBadge(variant, text) {
  statusBadgeEl.dataset.variant = variant;
  statusBadgeEl.textContent = text;
}

function render(state) {
  resetCopyFeedback();

  const hasValidationError = state.status === UI_STATUS.INVALID_INPUT;
  inputErrorEl.hidden = !hasValidationError;
  inputErrorEl.textContent = hasValidationError ? state.validationError : "";
  messageInput.setAttribute("aria-invalid", hasValidationError ? "true" : "false");

  const isLoading = state.status === UI_STATUS.LOADING;
  const isReady = state.status === UI_STATUS.READY;
  const isManual = state.status === UI_STATUS.MANUAL_REVIEW;
  const isIdle = state.status === UI_STATUS.IDLE || hasValidationError;

  submitButton.dataset.loading = isLoading ? "true" : "false";
  resultSection.dataset.status = state.status;

  idleViewEl.hidden = !isIdle;
  loadingViewEl.hidden = !isLoading;
  readyViewEl.hidden = !isReady;
  manualViewEl.hidden = !isManual;

  if (isReady) {
    setStatusBadge("ready", "Черновик готов");
    topicLabelEl.textContent = state.topicLabel ?? "";
    topicCodeEl.textContent = state.topic ?? "";
    draftTextEl.textContent = state.draft ?? "";
    copyButton.disabled = false;
  } else {
    // Explicitly clear previous topic and draft DOM nodes so stale content never leaks.
    topicLabelEl.textContent = "";
    topicCodeEl.textContent = "";
    draftTextEl.textContent = "";
    copyButton.disabled = true;
  }

  if (isManual) {
    setStatusBadge("manual", "Ручной разбор");
    manualTitleEl.textContent = state.noticeTitle;
    manualMessageEl.textContent = state.noticeMessage;
  } else {
    manualTitleEl.textContent = "";
    manualMessageEl.textContent = "";
  }

  if (isLoading) {
    setStatusBadge("loading", "Анализ заявки…");
  } else if (hasValidationError) {
    setStatusBadge("error", "Проверьте ввод");
  } else if (isIdle) {
    setStatusBadge("idle", "Ожидание заявки");
  }
}

const controller = createTriageController({
  requestTriage: postTriage,
  onStateChange: render,
});

render(controller.getState());

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const nextState = await controller.submit(messageInput.value);
  if (nextState.status === UI_STATUS.INVALID_INPUT) {
    messageInput.focus();
  }
});

messageInput.addEventListener("input", () => {
  if (controller.getState().status === UI_STATUS.INVALID_INPUT && messageInput.value.trim().length > 0) {
    controller.reset();
  }
});

messageInput.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    form.requestSubmit();
  }
});

clearButton.addEventListener("click", () => {
  messageInput.value = "";
  controller.reset();
  messageInput.focus();
});

copyButton.addEventListener("click", async () => {
  const { draft } = controller.getState();
  if (!draft) {
    return;
  }

  try {
    await navigator.clipboard.writeText(draft);
    copyButton.textContent = "Скопировано";
    copyButton.dataset.copied = "true";
    copyFeedbackTimer = setTimeout(resetCopyFeedback, 2_000);
  } catch {
    copyButton.textContent = "Не удалось скопировать";
    copyFeedbackTimer = setTimeout(resetCopyFeedback, 2_000);
  }
});

for (const presetButton of presetButtons) {
  presetButton.addEventListener("click", () => {
    messageInput.value = presetButton.dataset.preset ?? "";
    messageInput.focus();
    if (controller.getState().status === UI_STATUS.INVALID_INPUT) {
      controller.reset();
    }
  });
}
