# Research Agent

An AI-powered research agent that investigates a given topic, gathers information from different sources, analyzes the findings, and generates a structured research report.

## Understand What We Are Building

Imagine a user submits the following request:

> Research React Server Components and explain their advantages and disadvantages.

The agent should be able to perform the following steps:

1. Analyze the user's request.
2. Break down the topic into smaller research questions.
3. Determine what information is needed to answer those questions.
4. Use web search tools to find relevant information.
5. Retrieve relevant web pages and extract their content.
6. Analyze and compare information from multiple sources.
7. Perform additional searches if the collected information is insufficient.
8. Generate a structured research report.
9. Include sources and references in the final report.

The key point is:

**The agent should not simply be a predefined sequence of function calls. It should be able to make decisions about what to do next based on the information it gathers.**

## Features

- Search the web for relevant information.
- Gather information from multiple sources.
- Analyze and summarize collected data.
- Generate structured research reports.
- Provide source references for findings.


## structure

```
                User
                  |
                  v
            Research Agent
                  |
                  v
              Planner
                  |
                  v
             LLM (OpenRouter)
                  |
                  v
          Tool Calling Decision
                  |
          +-------+-------+
          |               |
          v               v
      Web Search       Web Fetch
          |               |
          v               v
       Results         Web Pages
          |               |
          +-------+-------+
                  |
                  v
             Research Memory
                  |
                  v
              Analyzer
                  |
                  v
             Report Writer
                  |
                  v
             Final Report
```

## Tech Stack

- TypeScript
- LLM API
- Web Search API

## Configuration

Copy `env-example` to `.env` and set the following variables:

| Variable                       | Default | Description                                                                 |
| ------------------------------ | ------- | --------------------------------------------------------------------------- |
| `OPENROUTER_API_KEY`           | —       | Required. Your OpenRouter API key.                                          |
| `CURRENT_MODEL`                | —       | Primary model ID to call.                                                   |
| `FALLBACK_MODELS`              | —       | Comma-separated fallback model IDs, tried in order.                         |
| `ALLOW_PAID_MODELS`            | `false` | When `false`, only free models (`:free` or zero-priced) are used.           |
| `LLM_TIMEOUT_MS`               | `30000` | Per-request timeout in milliseconds.                                        |
| `LLM_MAX_ATTEMPTS`             | `3`     | Retry attempts per model before falling back to the next one.               |
| `LLM_MAX_DISCOVERED_FALLBACKS` | `3`     | How many auto-discovered free models to try as a last resort.               |
| `LLM_MAX_SUGGESTIONS`          | `5`     | Number of suggested free models shown when all attempts fail.               |

## Error Handling

LLM failures are classified into `LlmError` instances (see `src/llm/errors.ts`) with a `kind`, a `retryable` flag, and optional `statusCode`, `retryAfterMs`, `model`, and `suggestions`.

| Kind                  | Retryable | Behavior                                                              |
| --------------------- | --------- | --------------------------------------------------------------------- |
| `rate-limit`          | yes       | Retried, honoring `Retry-After` headers when present.                 |
| `timeout`             | yes       | Retried, then falls back to the next model.                           |
| `connection`          | yes       | Retried on network/socket failures.                                   |
| `empty-response`      | yes       | Retried when the model returns no content.                            |
| `server`              | 5xx only  | Retried on OpenRouter server errors.                                  |
| `model-unavailable`   | no        | Immediately falls back to the next model.                             |
| `auth`                | no        | Fatal: invalid API key or access.                                     |
| `payment`             | no        | Fatal: insufficient credits or quota.                                 |
| `bad-request`         | no        | Fatal: malformed request (HTTP 400/422).                              |
| `aborted`             | no        | Fatal: cancelled via `AbortSignal`.                                   |
| `paid-model-blocked`  | no        | Fatal: paid model rejected while `ALLOW_PAID_MODELS=false`.           |
| `unknown`             | no        | Unclassified error passed through with its original message.          |

Retries use exponential backoff with jitter (`src/utils/retry.ts`). When every model is exhausted, the client discovers free models from OpenRouter, tries a few as a last resort, and finally throws a `LlmError` listing the models tried and free-model suggestions.

## Goal

The goal of this project is to explore AI Agent development, understand tool calling, planning, context management, and the agent execution loop.
