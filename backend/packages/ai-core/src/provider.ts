export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type GenerateRequest = {
  messages: ChatMessage[];
  jsonSchema: object;
  timeoutMs: number;
  signal?: AbortSignal;
};

export type GenerateResult = { text: string; model: string };

// A model runtime. Swapping Ollama for another local or cloud runtime only means adding a provider.
export interface LlmProvider {
  id: string;
  location: 'local' | 'cloud';
  listModels(): Promise<string[] | null>;
  generateJson(request: GenerateRequest): Promise<GenerateResult>;
}

export type OllamaOptions = {
  baseUrl?: string;
  model: string;
  // Caps output length so a looping model fails fast instead of hanging (spike S1 finding).
  maxOutputTokens?: number;
};

// Ollama on the same PC. Only 127.0.0.1 is used; nothing is exposed to the network.
export function ollamaProvider(options: OllamaOptions): LlmProvider {
  const baseUrl = options.baseUrl ?? 'http://127.0.0.1:11434';

  return {
    id: 'ollama',
    location: 'local',

    async listModels() {
      try {
        const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return null;
        const body = (await res.json()) as { models: { name: string }[] };
        return body.models.map((m) => m.name);
      } catch {
        return null;
      }
    },

    async generateJson(request) {
      const timeout = AbortSignal.timeout(request.timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model: options.model,
          stream: false,
          format: request.jsonSchema,
          options: { temperature: 0.2, num_predict: options.maxOutputTokens ?? 2000 },
          messages: request.messages,
        }),
      });
      if (!res.ok) throw new Error(`ollama returned ${res.status}`);
      const body = (await res.json()) as { message: { content: string }; model: string };
      return { text: body.message.content, model: body.model ?? options.model };
    },
  };
}
