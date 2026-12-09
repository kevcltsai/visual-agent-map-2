/** AI provider port. Domain/research code depends only on this interface, never on an SDK. */
export interface SourceRef { readonly title: string; readonly url: string; }
export interface CompletionRequest {
  readonly system: string;
  readonly prompt: string;
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
}
export interface CompletionResult { readonly text: string; readonly sources?: readonly SourceRef[]; }
export interface AgentProvider {
  readonly id: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); this.name = "ProviderError"; }
}

export interface RetryOptions { readonly retries?: number; readonly delayMs?: number; readonly sleep?: (ms: number) => Promise<void>; }

/** Calls a provider, retrying only errors explicitly marked retryable. Abort is never retried. */
export async function completeWithRetry(provider: AgentProvider, request: CompletionRequest, options: RetryOptions = {}): Promise<CompletionResult> {
  const retries = Math.max(0, options.retries ?? 2);
  const sleep = options.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(request.signal);
    try {
      const result = await provider.complete(request);
      if (typeof result?.text !== "string") throw new ProviderError("Provider returned no text", false);
      return result;
    } catch (error) {
      const retryable = error instanceof ProviderError && error.retryable;
      if (!retryable || attempt >= retries || request.signal?.aborted) throw error;
      await sleep((options.delayMs ?? 500) * 2 ** attempt);
    }
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ProviderError("Request aborted", false);
}

export type FakeResponder = (request: CompletionRequest, callIndex: number) => CompletionResult | string | Error;

/** Deterministic in-memory provider for tests and offline development. Makes no network calls. */
export class FakeProvider implements AgentProvider {
  readonly id = "fake";
  readonly calls: CompletionRequest[] = [];
  constructor(private readonly responder: FakeResponder) {}
  async complete(request: CompletionRequest): Promise<CompletionResult> {
    throwIfAborted(request.signal);
    const index = this.calls.length;
    this.calls.push(request);
    const out = this.responder(request, index);
    if (out instanceof Error) throw out;
    return typeof out === "string" ? { text: out } : out;
  }
}
