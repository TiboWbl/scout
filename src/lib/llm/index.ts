// Provider-agnostic LLM access. Callers only ever send redacted content: no name, email, phone or
// address reaches a provider.
//
// Several free sources, tried in order (LLM_PROVIDERS, default: every one configured):
// - groq: free plan without a card, fast; several models, each with its own daily quota;
// - ollama: an open model run on the machine itself (the scheduled job installs it): no account, no
//   key, no quota, nothing leaves the machine; slower, so it is the fallback;
// - mistral: kept for a paid key (its free API ended in November 2026).
// A model that refuses (quota, outage, plan) hands over to the next one; when none answers, the
// caller gets LlmUnavailableError and says so: never an approximate result.

export type Tier = "fast" | "strong";

export interface LlmProvider {
  readonly name: string;
  /** Returns the parsed JSON object produced by the model. */
  json(input: { system: string; user: string; tier: Tier }): Promise<unknown>;
}

// Pace of request starts for remote providers (Groq's free plan: 30 requests a minute).
export const MIN_INTERVAL_MS = Number(process.env.LLM_MIN_INTERVAL_MS) || 2100;
const RETRIES = 3;

// Raised when no model can answer: callers surface a clear message and retry, never an approximate result.
export class LlmUnavailableError extends Error {
  constructor(cause?: unknown) {
    // The cause is a provider name or an HTTP status, never user content: safe to log.
    super(`LLM unavailable: ${String(cause ?? "unknown")}`, { cause });
    this.name = "LlmUnavailableError";
  }
}

type Source = {
  name: string;
  url: string;
  key: string | null;
  models: string[];
  // A local model answers one request at a time: requests wait for the previous answer.
  serial: boolean;
  timeoutMs: number;
  // Extra request fields for a model (reasoning models think briefly: the answer is a short JSON).
  extra?: (model: string) => Record<string, unknown>;
};

class OpenAiCompatible implements LlmProvider {
  readonly name: string;
  private queue: Promise<unknown> = Promise.resolve();
  private lastStart = 0;
  // Models out of quota for the day (or refused by the plan) are skipped until the process ends.
  private exhausted = new Set<string>();
  constructor(private s: Source) {
    this.name = s.name;
  }

  // Remote: spaced starts, requests side by side. Local: one at a time.
  private schedule<T>(task: () => Promise<T>): Promise<T> {
    if (this.s.serial) {
      const run = this.queue.then(task, task);
      this.queue = run.catch(() => undefined);
      return run;
    }
    const slot = this.queue.then(async () => {
      const wait = this.lastStart + MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastStart = Date.now();
    });
    this.queue = slot;
    return slot.then(task);
  }

  async json({ system, user }: { system: string; user: string; tier: Tier }) {
    for (const model of this.s.models) {
      if (this.exhausted.has(model)) continue;
      const answer = await this.ask(model, system, user);
      if (answer !== undefined) return answer;
    }
    throw new LlmUnavailableError(`${this.s.name}: no model answered`);
  }

  // undefined: this model cannot answer now, try the next one.
  private async ask(model: string, system: string, user: string): Promise<unknown> {
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      const res = await this.schedule(() =>
        fetch(`${this.s.url}/chat/completions`, {
          method: "POST",
          headers: { ...(this.s.key ? { Authorization: `Bearer ${this.s.key}` } : {}), "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            ...(this.s.extra?.(model) ?? {}),
          }),
          signal: AbortSignal.timeout(this.s.timeoutMs),
        }).catch(() => null),
      );
      if (!res) return undefined; // unreachable or too slow: the next model
      if (res.status === 429) {
        // A short wait for the per-minute limit; a long one means the day's quota: the next model.
        const after = Number(res.headers.get("retry-after"));
        if (Number.isFinite(after) && after > 0 && after <= 30) {
          await new Promise((r) => setTimeout(r, after * 1000));
          continue;
        }
        this.exhausted.add(model);
        return undefined;
      }
      if (res.status >= 500) {
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
        continue;
      }
      if (!res.ok) {
        // 401, 402, 403, 404: this model is not available on this plan.
        this.exhausted.add(model);
        return undefined;
      }
      const body = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
      const text = body?.choices?.[0]?.message?.content ?? "";
      try {
        return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      } catch {
        continue; // malformed JSON: asked again
      }
    }
    return undefined;
  }
}

class Chain implements LlmProvider {
  readonly name: string;
  constructor(private providers: LlmProvider[]) {
    this.name = providers.map((p) => p.name).join(">");
  }
  async json(input: { system: string; user: string; tier: Tier }) {
    for (const p of this.providers) {
      try {
        return await p.json(input);
      } catch (error) {
        if (!(error instanceof LlmUnavailableError)) throw error;
      }
    }
    throw new LlmUnavailableError(`${this.name}: no provider answered`);
  }
}

const list = (v: string | undefined, fallback: string[]) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : fallback);

function source(name: string): LlmProvider | null {
  if (name === "groq" && process.env.GROQ_API_KEY)
    return new OpenAiCompatible({
      name,
      url: "https://api.groq.com/openai/v1",
      key: process.env.GROQ_API_KEY,
      models: list(process.env.GROQ_MODELS, ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b"]),
      serial: false,
      timeoutMs: 60_000,
      extra: (model) => (model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
    });
  if (name === "ollama" && process.env.OLLAMA_URL)
    return new OpenAiCompatible({
      name,
      url: `${process.env.OLLAMA_URL.replace(/\/$/, "")}/v1`,
      key: null,
      models: list(process.env.OLLAMA_MODEL, ["qwen2.5:3b-instruct"]),
      serial: true,
      // A machine without a graphics card reads a long posting slowly.
      timeoutMs: 240_000,
    });
  if (name === "mistral" && process.env.MISTRAL_API_KEY)
    return new OpenAiCompatible({
      name,
      url: "https://api.mistral.ai/v1",
      key: process.env.MISTRAL_API_KEY,
      models: list(process.env.LLM_MODEL_FAST, ["ministral-14b-2512"]),
      serial: false,
      timeoutMs: 60_000,
    });
  return null;
}

let cached: LlmProvider | null = null;
export function getLlm(): LlmProvider {
  if (cached) return cached;
  const providers = list(process.env.LLM_PROVIDERS, ["groq", "ollama", "mistral"])
    .map(source)
    .filter((p): p is LlmProvider => p !== null);
  if (providers.length === 0) throw new LlmUnavailableError("no provider configured");
  cached = providers.length === 1 ? providers[0] : new Chain(providers);
  return cached;
}

// Shown where a feature needs a model that cannot answer: what is happening and what still works.
export const LLM_UNAVAILABLE_MESSAGE = "Cette fonction revient très bientôt : on installe une nouvelle IA, gratuite, qui tourne chez Scout. Le tri des offres et le reste marchent, et tu peux modifier ta recherche à la main.";
