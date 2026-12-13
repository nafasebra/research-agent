import {
  ConnectionError,
  OpenRouterError,
  RequestAbortedError,
  RequestTimeoutError,
  ResponseValidationError,
  SDKValidationError,
} from "@openrouter/sdk/models/errors";
import type { Model } from "@openrouter/sdk/models";

export type LlmErrorKind =
  | "rate-limit"
  | "model-unavailable"
  | "paid-model-blocked"
  | "connection"
  | "timeout"
  | "empty-response"
  | "auth"
  | "payment"
  | "server"
  | "bad-request"
  | "aborted"
  | "unknown";

export type LlmErrorInit = {
  kind: LlmErrorKind;
  retryable: boolean;
  cause?: unknown;
  statusCode?: number | undefined;
  retryAfterMs?: number | undefined;
  model?: string | undefined;
  suggestions?: string[] | undefined;
};

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  readonly retryable: boolean;
  readonly statusCode: number | undefined;
  readonly retryAfterMs: number | undefined;
  readonly model: string | undefined;
  readonly suggestions: string[] | undefined;

  constructor(message: string, init: LlmErrorInit) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "LlmError";
    this.kind = init.kind;
    this.retryable = init.retryable;
    this.statusCode = init.statusCode;
    this.retryAfterMs = init.retryAfterMs;
    this.model = init.model;
    this.suggestions = init.suggestions;
  }
}

function makeError(
  kind: LlmErrorKind,
  retryable: boolean,
  message: string,
  extras: Omit<LlmErrorInit, "kind" | "retryable"> = {},
): LlmError {
  return new LlmError(message, { kind, retryable, ...extras });
}

function describe(model: string | undefined, message: string): string {
  return model === undefined ? message : `${message} (model: ${model})`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (isRecord(error) && typeof error.message === "string") return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function getStatusCode(error: unknown): number | undefined {
  if (error instanceof OpenRouterError) return error.statusCode;
  if (!isRecord(error)) return undefined;

  if (typeof error.statusCode === "number") return error.statusCode;
  if (typeof error.status === "number") return error.status;

  const response = error.response;
  if (isRecord(response) && typeof response.status === "number") {
    return response.status;
  }

  return undefined;
}

function getHeaders(error: unknown): Headers | undefined {
  if (error instanceof OpenRouterError) return error.headers;
  if (!isRecord(error)) return undefined;

  if (error.headers instanceof Headers) return error.headers;

  const response = error.response;
  if (isRecord(response) && response.headers instanceof Headers) {
    return response.headers;
  }

  return undefined;
}

function getRetryAfterMs(error: unknown): number | undefined {
  const headers = getHeaders(error);
  if (headers === undefined) return undefined;

  const raw =
    headers.get("retry-after") ??
    headers.get("x-ratelimit-reset-requests") ??
    headers.get("x-ratelimit-reset");
  if (raw === null || raw.trim() === "") return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));

  const date = Date.parse(raw);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - Date.now());
}

function isAbortError(error: unknown, message: string): boolean {
  if (error instanceof RequestAbortedError) return true;
  if (isRecord(error) && error.name === "AbortError") return true;
  return /\babort(?:ed)?\b/.test(message);
}

function isConnectionMessage(message: string): boolean {
  return /fetch failed|econnrefused|econnreset|enotfound|eai_again|socket hang up|connection (?:error|refused|reset|closed)|getaddrinfo|und_err|network error|network is unreachable/.test(
    message,
  );
}

function isModelUnavailable(
  statusCode: number | undefined,
  message: string,
): boolean {
  const modelMessage =
    /no endpoints found|no available model|not a valid model|unknown model|model .+not found|model .+does not exist|model .+is not available|model .+unavailable|model .+deprecated|no model .+found/.test(
      message,
    );
  if (modelMessage) return true;
  return statusCode === 404;
}

export function classifyLlmError(error: unknown, model?: string): LlmError {
  if (error instanceof LlmError) return error;

  const statusCode = getStatusCode(error);
  const rawMessage = errorMessage(error);
  const message = rawMessage.toLowerCase();
  const retryAfterMs = getRetryAfterMs(error);
  const base = { cause: error, statusCode, retryAfterMs, model };

  if (isAbortError(error, message)) {
    return makeError(
      "aborted",
      false,
      describe(model, "The request was aborted before the model replied."),
      base,
    );
  }

  if (statusCode === 429 || /rate.?limit|too many requests/.test(message)) {
    const wait =
      retryAfterMs === undefined
        ? ""
        : ` Retry after ~${Math.ceil(retryAfterMs / 1000)}s.`;
    return makeError(
      "rate-limit",
      true,
      describe(model, `OpenRouter rate-limited the request.${wait}`),
      base,
    );
  }

  if (
    error instanceof RequestTimeoutError ||
    statusCode === 408 ||
    /timed?\s*out|timeout|etimedout|deadline exceeded/.test(message)
  ) {
    return makeError(
      "timeout",
      true,
      describe(model, "The request to OpenRouter timed out."),
      base,
    );
  }

  if (error instanceof ConnectionError || isConnectionMessage(message)) {
    return makeError(
      "connection",
      true,
      describe(model, "Could not reach OpenRouter (connection issue)."),
      base,
    );
  }

  if (isModelUnavailable(statusCode, message)) {
    return makeError(
      "model-unavailable",
      false,
      describe(model, "The model is unavailable or no longer exists."),
      base,
    );
  }

  if (statusCode === 401 || statusCode === 403) {
    return makeError(
      "auth",
      false,
      describe(model, "OpenRouter rejected the API key or access."),
      base,
    );
  }

  if (statusCode === 402) {
    return makeError(
      "payment",
      false,
      describe(model, "OpenRouter reports insufficient credits or quota."),
      base,
    );
  }

  if (statusCode === 400 || statusCode === 422) {
    return makeError(
      "bad-request",
      false,
      describe(model, `OpenRouter rejected the request: ${rawMessage}`),
      base,
    );
  }

  if (
    error instanceof SDKValidationError ||
    error instanceof ResponseValidationError
  ) {
    return makeError(
      "server",
      false,
      describe(model, "OpenRouter returned a response that could not be parsed."),
      base,
    );
  }

  if (statusCode !== undefined && statusCode >= 500) {
    return makeError(
      "server",
      true,
      describe(model, "OpenRouter had a server error."),
      base,
    );
  }

  if (/timed?\s*out|timeout/.test(message)) {
    return makeError(
      "timeout",
      true,
      describe(model, "The request to OpenRouter timed out."),
      base,
    );
  }

  return makeError(
    "unknown",
    false,
    describe(model, rawMessage || "Unknown LLM error."),
    base,
  );
}

export function emptyResponseError(model?: string): LlmError {
  return makeError(
    "empty-response",
    true,
    describe(model, "The model returned an empty response."),
    { model },
  );
}

export function paidModelBlockedError(
  blocked: string[],
  suggestions: string[],
): LlmError {
  const blockedText = blocked.map((id) => `"${id}"`).join(", ");
  const suggestionText =
    suggestions.length > 0
      ? ` Try these free models instead: ${suggestions.join(", ")}.`
      : " Browse free models at https://openrouter.ai/models?max_price=0.";

  return makeError(
    "paid-model-blocked",
    false,
    `Refusing to switch to paid model${blocked.length === 1 ? "" : "s"} ${blockedText}.${suggestionText}`,
    { suggestions },
  );
}

export function isFatalLlmError(error: LlmError): boolean {
  return (
    error.kind === "auth" ||
    error.kind === "payment" ||
    error.kind === "bad-request" ||
    error.kind === "aborted" ||
    error.kind === "paid-model-blocked"
  );
}

export function isFreeModel(model: Pick<Model, "id" | "pricing">): boolean {
  if (model.id.endsWith(":free")) return true;

  const prompt = Number(model.pricing.prompt);
  const completion = Number(model.pricing.completion);
  const request =
    model.pricing.request === undefined ? 0 : Number(model.pricing.request);

  return prompt === 0 && completion === 0 && request === 0;
}
