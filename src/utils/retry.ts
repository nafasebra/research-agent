export type RetryContext = {
  attempt: number;
  maxAttempts: number;
  error: unknown;
  delayMs: number;
};

export type RetryOptions = {
  maxAttempts?: number | undefined;
  baseDelayMs?: number | undefined;
  maxDelayMs?: number | undefined;
  factor?: number | undefined;
  jitter?: number | undefined;
  signal?: AbortSignal | undefined;
  shouldRetry?: ((error: unknown, attempt: number) => boolean) | undefined;
  getDelayMs?:
    | ((error: unknown, attempt: number) => number | undefined)
    | undefined;
  onRetry?: ((context: RetryContext) => void) | undefined;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason ?? new Error("Operation aborted");
  }
}

export async function sleep(
  ms: number,
  signal?: AbortSignal | undefined,
): Promise<void> {
  if (ms <= 0) {
    throwIfAborted(signal);
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      cleanup();
      reject(signal?.reason ?? new Error("Operation aborted"));
    };

    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function retry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 3));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 500);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 8_000);
  const factor = Math.max(1, options.factor ?? 2);
  const jitter = clamp(options.jitter ?? 0.2, 0, 1);

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    throwIfAborted(options.signal);

    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;

      if (
        attempt >= maxAttempts ||
        options.shouldRetry?.(error, attempt) === false
      ) {
        throw error;
      }

      const backoff = Math.min(
        maxDelayMs,
        baseDelayMs * factor ** (attempt - 1),
      );
      const randomized = backoff + Math.random() * backoff * jitter;
      const override = options.getDelayMs?.(error, attempt);
      const delayMs = Math.max(0, override ?? randomized);

      options.onRetry?.({ attempt, maxAttempts, error, delayMs });
      await sleep(delayMs, options.signal);
    }
  }

  throw lastError;
}
