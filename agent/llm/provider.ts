import { config, type AIConfig } from "../config.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  name?: string;
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface CompletionResult {
  content: string | null;
  tool_calls?: ToolCall[];
  model: string;
  provider: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

interface UsageRun {
  prompt_tokens: number;
  completion_tokens: number;
  calls: number;
}

const usageTotals: Record<string, UsageRun> = {};

export function getUsageTotals(): Record<string, UsageRun> {
  return Object.fromEntries(
    Object.entries(usageTotals).map(([k, v]) => [k, { ...v }]),
  );
}

function trackUsage(provider: string, model: string, usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }): void {
  const key = `${provider}/${model}`;
  const run = usageTotals[key] || { prompt_tokens: 0, completion_tokens: 0, calls: 0 };
  run.prompt_tokens += usage?.prompt_tokens || 0;
  run.completion_tokens += usage?.completion_tokens || 0;
  run.calls += 1;
  usageTotals[key] = run;
}

// --- 429 / transient-error retry policy (research-backed, OpenAI/Groq behaviour) ---
// Retry only temporary failures: 429 rate limit, 408 timeout, 5xx. Never retry
// 4xx client errors (400/401/403/404) — those are permanent.
const RETRYABLE_STATUS = new Set([429, 408, 500, 502, 503, 504]);
const MAX_RETRIES = 3;
const RETRY_INITIAL_MS = 700;
const RETRY_MAX_MS = 9000;
const RETRY_DEADLINE_MS = 55000; // give up after ~55s of total retrying
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

// Exponential backoff with jitter, honouring Groq/OpenAI's `retry-after` header
// when present (which tells us exactly how long to back off).
function retryDelayMs(attempt: number, retryAfter?: string): number {
  if (retryAfter) {
    const seconds = parseFloat(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(60_000, seconds * 1000);
    }
  }
  const base = Math.min(RETRY_MAX_MS, RETRY_INITIAL_MS * 2 ** attempt);
  const jitter = base * (0.5 + Math.random() * 0.5); // 50-100% — breaks thundering herd
  return Math.min(RETRY_MAX_MS, base + jitter);
}

export class LLMProvider {
  private cfg: AIConfig;

  constructor(cfg: AIConfig) {
    this.cfg = cfg;
  }

  get providerName(): string {
    return this.cfg.provider;
  }

  get modelName(): string {
    return this.cfg.model;
  }

  async complete(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
  ): Promise<CompletionResult> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${this.cfg.apiKey}`,
    };

    if (this.cfg.provider === "github-models") {
      headers["User-Agent"] = "ai-guardian/1.0";
    }

    const body: Record<string, unknown> = {
      model: this.cfg.model,
      messages,
      max_tokens: 4096,
      temperature: 0.2,
    };

    if (this.cfg.provider === "glm") {
      body.thinking = { type: "disabled" };
    }

    if (tools && tools.length > 0) {
      body.tools = tools;
      if (this.cfg.provider === "nvidia-nim") {
        body.tool_choice = "any";
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    const startedAt = Date.now();
    let response: Response;
    let attempt = 0;

    for (;;) {
      let networkErr: unknown;
      try {
        response = await fetch(`${this.cfg.endpoint}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        networkErr = err;
      }

      // Network-level failure (timeout, connection reset) — retryable.
      if (networkErr) {
        const isTimeout = networkErr instanceof Error && networkErr.name === "AbortError";
        const exhausted = attempt >= MAX_RETRIES || Date.now() - startedAt > RETRY_DEADLINE_MS;
        if (!isTimeout && exhausted) {
          clearTimeout(timer);
          throw networkErr;
        }
        if (attempt < MAX_RETRIES && Date.now() - startedAt < RETRY_DEADLINE_MS) {
          console.warn(`[llm] ${this.cfg.provider} network failure — retrying in ${(retryDelayMs(attempt) / 1000).toFixed(1)}s`);
          await sleep(retryDelayMs(attempt));
          attempt += 1;
          continue;
        }
        clearTimeout(timer);
        throw new Error(isTimeout ? `[${this.cfg.provider}] Request timed out after 90s` : String(networkErr));
      }

      if (response!.ok) {
        clearTimeout(timer);
        break;
      }

      // HTTP error — retry only transient statuses, and only up to the cap.
      const status = response!.status;
      const retryAfter = response!.headers.get("retry-after") || undefined;
      const errText = await response!.text().catch(() => "unknown");
      const canRetry =
        RETRYABLE_STATUS.has(status) &&
        attempt < MAX_RETRIES &&
        Date.now() - startedAt < RETRY_DEADLINE_MS;

      if (!canRetry) {
        clearTimeout(timer);
        throw new Error(
          `[${this.cfg.provider}] ${status} ${response!.statusText}: ${errText.slice(0, 500)}`,
        );
      }

      const wait = retryDelayMs(attempt, retryAfter);
      console.warn(
        `[llm] ${this.cfg.provider} ${status} (attempt ${attempt + 1}/${MAX_RETRIES}) — retrying in ${(wait / 1000).toFixed(1)}s`,
      );
      await sleep(wait);
      attempt += 1;
    }

    const data = (await response!.json()) as {
      choices: Array<{
        message: {
          content: string | null;
          tool_calls?: Array<{
            id: string;
            type: "function";
            function: { name: string; arguments: string };
          }>;
        };
      }>;
      model: string;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };

    const choice = data.choices?.[0]?.message;
    if (!choice) {
      throw new Error(`[${this.cfg.provider}] Empty response: ${JSON.stringify(data).slice(0, 300)}`);
    }

    trackUsage(this.cfg.provider, data.model || this.cfg.model, data.usage);

    return {
      content: choice.content,
      tool_calls: choice.tool_calls?.map((tc) => ({
        id: tc.id,
        type: "function" as const,
        function: {
          name: tc.function.name,
          arguments: tc.function.arguments,
        },
      })),
      model: data.model,
      provider: this.cfg.provider,
      usage: data.usage && {
        prompt_tokens: data.usage.prompt_tokens || 0,
        completion_tokens: data.usage.completion_tokens || 0,
        total_tokens: data.usage.total_tokens || 0,
      },
    };
  }

  async completeWithFallback(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
  ): Promise<CompletionResult> {
    const providers = [
      { name: "primary", cfg: config.ai.primary },
      { name: "deepAnalysis", cfg: config.ai.deepAnalysis },
      { name: "fallback", cfg: config.ai.fallback },
    ];

    const errors: string[] = [];

    for (const { name, cfg } of providers) {
      if (!cfg.apiKey) {
        errors.push(`[${name}/${cfg.provider}] No API key configured`);
        continue;
      }
      try {
        const provider = new LLMProvider(cfg);
        return await provider.complete(messages, tools);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`[${name}/${cfg.provider}] ${msg}`);
        console.warn(`[llm] ${name} (${cfg.provider}) failed: ${msg}`);
      }
    }

    throw new Error(`All providers failed:\n${errors.join("\n")}`);
  }
}
