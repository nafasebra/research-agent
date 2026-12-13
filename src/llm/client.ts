import "dotenv/config";
import process from "node:process";
import { OpenRouter } from "@openrouter/sdk";
import type { ChatMessages, ChatResult, Model } from "@openrouter/sdk/models";
import {
  classifyLlmError,
  emptyResponseError,
  isFatalLlmError,
  isFreeModel,
  LlmError,
  paidModelBlockedError,
} from "./errors.js";
import { retry } from "../utils/retry.js";

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
  throw new Error(
    "OPENROUTER_API_KEY is not set. Copy env-example to .env and add your key.",
  );
}

export const client = new OpenRouter({
  apiKey,
  appTitle: "Research Agent",
  // httpReferer: "https://github.com/nafasebra/research-agent", // your app httpreferer
});

export const primaryModel = process.env.CURRENT_MODEL?.trim() || undefined;

const explicitFallbackModels = parseModelList(process.env.FALLBACK_MODELS);
const freeOnlyDefault =
  process.env.ALLOW_PAID_MODELS?.trim().toLowerCase() !== "true";
const requestTimeoutMs = readPositiveInt("LLM_TIMEOUT_MS", 30_000);
const maxAttempts = readPositiveInt("LLM_MAX_ATTEMPTS", 3);
const maxDiscoveredFallbacks = readNonNegativeInt(
  "LLM_MAX_DISCOVERED_FALLBACKS",
  3,
);
const maxSuggestions = readPositiveInt("LLM_MAX_SUGGESTIONS", 5);

export type ChatOptions = {
  model?: string | undefined;
  freeOnly?: boolean | undefined;
  maxAttempts?: number | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
};

export type FreeModelInfo = {
  id: string;
  name: string;
  contextLength: number | null;
};

let freeModelCache: FreeModelInfo[] | undefined;

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    console.warn(`[llm] Ignoring invalid ${name}=${raw}; using ${fallback}.`);
    return fallback;
  }

  return Math.floor(value);
}

function readNonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;

  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.warn(`[llm] Ignoring invalid ${name}=${raw}; using ${fallback}.`);
    return fallback;
  }

  return Math.floor(value);
}

function parseModelList(raw: string | undefined): string[] {
  if (!raw) return [];

  const seen = new Set<string>();
  const models: string[] = [];

  for (const part of raw.split(",")) {
    const id = part.trim();
    if (id !== "" && !seen.has(id)) {
      seen.add(id);
      models.push(id);
    }
  }

  return models;
}

function isLikelyFreeModelId(modelId: string): boolean {
  return modelId.endsWith(":free");
}

function toFreeModelInfo(model: Model): FreeModelInfo {
  return {
    id: model.id,
    name: model.name,
    contextLength: model.contextLength,
  };
}

async function fetchFreeModels(usePriceFilter: boolean): Promise<FreeModelInfo[]> {
  const page = await client.models.list(
    {
      outputModalities: "text",
      limit: 1000,
      ...(usePriceFilter ? { maxPrice: 0, maxOutputPrice: 0 } : {}),
    },
    { timeoutMs: requestTimeoutMs, retries: { strategy: "none" } },
  );

  return page.result.data.filter((model) => isFreeModel(model)).map(toFreeModelInfo);
}

export async function listFreeModels(
  limit = maxSuggestions,
): Promise<FreeModelInfo[]> {
  if (freeModelCache !== undefined) {
    return freeModelCache.slice(0, limit);
  }

  for (const usePriceFilter of [true, false]) {
    try {
      const freeModels = await fetchFreeModels(usePriceFilter);
      if (freeModels.length > 0) {
        freeModelCache = freeModels;
        return freeModelCache.slice(0, limit);
      }
    } catch (error) {
      const failure = classifyLlmError(error);
      console.warn(`[llm] Could not list OpenRouter models: ${failure.message}`);
    }
  }

  freeModelCache = [];
  return freeModelCache;
}

function extractContent(choices: ChatResult["choices"]): string {
  const content = choices[0]?.message.content;

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");
  }

  return "";
}

async function callModel(
  messages: ChatMessages[],
  modelId: string,
  attempts: number,
  timeout: number,
  signal: AbortSignal | undefined,
): Promise<string> {
  return retry(
    async () => {
      const result = await client.chat.send(
        { chatRequest: { model: modelId, messages } },
        {
          timeoutMs: timeout,
          retries: { strategy: "none" },
          ...(signal === undefined ? {} : { signal }),
        },
      );

      const content = extractContent(result.choices);
      if (content.trim().length === 0) {
        throw emptyResponseError(modelId);
      }

      return content;
    },
    {
      maxAttempts: attempts,
      shouldRetry: (error) => classifyLlmError(error, modelId).retryable,
      getDelayMs: (error) => classifyLlmError(error, modelId).retryAfterMs,
      onRetry: ({ attempt, maxAttempts: total, error, delayMs }) => {
        const failure = classifyLlmError(error, modelId);
        console.warn(
          `[llm] ${failure.kind} on ${modelId} (attempt ${attempt}/${total}); retrying in ${delayMs}ms.`,
        );
      },
      signal,
    },
  );
}

function warnFailure(failure: LlmError, hasNext: boolean): void {
  const suffix = hasNext ? " Falling back to the next model." : "";
  console.warn(`[llm] ${failure.message}${suffix}`);
}

function formatSuggestions(models: FreeModelInfo[]): string {
  return models
    .map((model) => {
      const context =
        model.contextLength === null
          ? ""
          : ` (${Math.round(model.contextLength / 1000)}k ctx)`;
      return `  - ${model.id} — ${model.name}${context}`;
    })
    .join("\n");
}

function buildExhaustedError(
  tried: string[],
  failures: LlmError[],
  suggestions: FreeModelInfo[],
  blockedPaid: string[],
  freeOnly: boolean,
): LlmError {
  const topSuggestions = suggestions.slice(0, maxSuggestions);
  const suggestionIds = topSuggestions.map((model) => model.id);

  if (topSuggestions.length > 0) {
    console.warn(
      `[llm] Free models available on OpenRouter:\n${formatSuggestions(topSuggestions)}`,
    );
  }

  if (blockedPaid.length > 0) {
    return paidModelBlockedError(blockedPaid, suggestionIds);
  }

  const last = failures.at(-1);
  if (last !== undefined) {
    const triedText =
      tried.length > 0 ? ` Tried: ${tried.join(", ")}.` : "";
    const scope = freeOnly ? "free model " : "";
    return new LlmError(
      `${last.message}${triedText} All ${scope}fallbacks failed.`,
      {
        kind: last.kind,
        retryable: false,
        cause: last,
        statusCode: last.statusCode,
        model: last.model,
        suggestions: suggestionIds,
      },
    );
  }

  return new LlmError(
    "No model is configured and no free model could be discovered. Set CURRENT_MODEL or FALLBACK_MODELS.",
    {
      kind: "model-unavailable",
      retryable: false,
      suggestions: suggestionIds,
    },
  );
}

export async function chat(
  messages: ChatMessages[],
  options: ChatOptions = {},
): Promise<string> {
  const freeOnly = options.freeOnly ?? freeOnlyDefault;
  const attempts = Math.max(1, Math.floor(options.maxAttempts ?? maxAttempts));
  const timeout = Math.max(1, Math.floor(options.timeoutMs ?? requestTimeoutMs));

  const candidates: string[] = [];
  const blockedPaid: string[] = [];
  const requestedPrimary = options.model ?? primaryModel;

  if (requestedPrimary !== undefined) {
    candidates.push(requestedPrimary);
  }

  for (const fallback of explicitFallbackModels) {
    if (freeOnly && !isLikelyFreeModelId(fallback)) {
      blockedPaid.push(fallback);
      continue;
    }
    if (!candidates.includes(fallback)) {
      candidates.push(fallback);
    }
  }

  const tried: string[] = [];
  const failures: LlmError[] = [];

  const tryModel = async (modelId: string): Promise<string> => {
    tried.push(modelId);
    return callModel(messages, modelId, attempts, timeout, options.signal);
  };

  for (const [index, modelId] of candidates.entries()) {
    try {
      return await tryModel(modelId);
    } catch (error) {
      const failure = classifyLlmError(error, modelId);
      failures.push(failure);
      if (isFatalLlmError(failure)) throw failure;
      warnFailure(failure, index < candidates.length - 1);
    }
  }

  let suggestions: FreeModelInfo[] = [];

  if (freeOnly || candidates.length === 0) {
    suggestions = await listFreeModels(maxSuggestions);

    const discovered = suggestions
      .map((model) => model.id)
      .filter((id) => !tried.includes(id))
      .slice(0, maxDiscoveredFallbacks);

    for (const [index, modelId] of discovered.entries()) {
      try {
        return await tryModel(modelId);
      } catch (error) {
        const failure = classifyLlmError(error, modelId);
        failures.push(failure);
        if (isFatalLlmError(failure)) throw failure;
        warnFailure(failure, index < discovered.length - 1);
      }
    }
  }

  throw buildExhaustedError(tried, failures, suggestions, blockedPaid, freeOnly);
}
