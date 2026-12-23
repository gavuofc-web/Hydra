import { chatCompletionResponseSchema, modelsResponseSchema } from '../engine/ai.schemas.js';
import type { AiErrorCategory, AiUsage, ProviderConfig } from '../engine/ai.types.js';
import { AiProviderError, type AiProvider, type FetchLike, type ProviderChatRequest, type ProviderChatResult } from './provider.interface.js';

interface HttpErrorBody {
  code?: string;
  type?: string;
  message?: string;
}

export function parseRetryAfterMs(headerValue: string | null, now = Date.now()): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 86_400_000);
  const date = Date.parse(headerValue);
  if (!Number.isNaN(date)) return Math.min(Math.max(date - now, 0), 86_400_000);
  return undefined;
}

function parseErrorBody(bodyText: string): HttpErrorBody {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: unknown; code?: unknown; type?: unknown } | string;
      message?: unknown;
      code?: unknown;
    };
    if (typeof parsed.error === 'string') return { message: parsed.error };
    if (parsed.error && typeof parsed.error === 'object') {
      return {
        code: typeof parsed.error.code === 'string' ? parsed.error.code : undefined,
        type: typeof parsed.error.type === 'string' ? parsed.error.type : undefined,
        message: typeof parsed.error.message === 'string' ? parsed.error.message : undefined,
      };
    }
    return {
      code: typeof parsed.code === 'string' ? parsed.code : undefined,
      message: typeof parsed.message === 'string' ? parsed.message : undefined,
    };
  } catch {
    return { message: bodyText.trim().slice(0, 300) || undefined };
  }
}

export function classifyHttpError(status: number, bodyText: string): AiErrorCategory {
  const body = parseErrorBody(bodyText);
  const fingerprint = `${body.code ?? ''} ${body.type ?? ''} ${body.message ?? ''}`.toLowerCase();

  if (status === 401) return 'auth';
  if (status === 402) return 'credits';
  if (status === 403) {
    return /(quota|credit|billing|balance|payment|insufficient)/.test(fingerprint) ? 'credits' : 'auth';
  }
  if (status === 429) {
    return /(quota_exceeded|insufficient_quota|credits?|billing|balance|budget|payment)/.test(fingerprint)
      ? 'credits'
      : 'rate_limit';
  }
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'unavailable';
  if (status === 400 || status === 404 || status === 409 || status === 413 || status === 422) return 'bad_request';
  return 'unknown';
}

function errorMessage(status: number, bodyText: string, apiKey: string): string {
  const parsed = parseErrorBody(bodyText);
  let message = parsed.message?.replace(/\s+/g, ' ').trim() || `HTTP ${status}`;
  if (apiKey.length >= 6) message = message.split(apiKey).join('[REDACTED]');
  message = message.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  return `${message.slice(0, 300)} (HTTP ${status})`;
}

function extractContent(content: string | Array<{ text: string }> | null | undefined): string | null {
  if (typeof content === 'string') return content.trim() || null;
  if (Array.isArray(content)) {
    const joined = content.map((part) => part.text).join('\n').trim();
    return joined || null;
  }
  return null;
}

/**
 * Implementação compartilhada do contrato Chat Completions da OpenAI, usado pelos
 * três provedores suportados. Cada adapter concreto fica em seu próprio arquivo e
 * pode evoluir sem alterar os demais.
 */
export abstract class OpenAiCompatibleProvider implements AiProvider {
  abstract readonly name: ProviderConfig['name'];

  constructor(
    readonly config: ProviderConfig,
    protected readonly fetchImpl: FetchLike = fetch,
  ) {}

  isConfigured(): boolean {
    return this.config.enabled && this.config.apiKey.trim().length > 0 && this.config.baseUrl.trim().length > 0;
  }

  protected endpoint(path: string): string {
    return `${this.config.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  protected async request(path: string, init: RequestInit, timeoutMs: number): Promise<{ text: string; headers: Headers; latencyMs: number }> {
    const controller = new AbortController();
    const startedAt = Date.now();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint(path), { ...init, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new AiProviderError('timeout', `Tempo limite de ${timeoutMs}ms excedido.`, {
            provider: this.name,
            cause: error,
          });
        }
        throw new AiProviderError('unavailable', `Falha de rede ao contatar o provedor: ${error instanceof Error ? error.message : String(error)}`, {
          provider: this.name,
          cause: error,
        });
      }

      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw new AiProviderError('unavailable', 'Falha ao ler a resposta do provedor.', {
          provider: this.name,
          cause: error,
        });
      }

      if (!response.ok) {
        const category = classifyHttpError(response.status, text);
        throw new AiProviderError(category, errorMessage(response.status, text, this.config.apiKey), {
          provider: this.name,
          statusCode: response.status,
          retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
        });
      }

      return { text, headers: response.headers, latencyMs: Date.now() - startedAt };
    } finally {
      clearTimeout(timer);
    }
  }

  private validateConfigured(): void {
    if (!this.isConfigured()) {
      throw new AiProviderError('not_configured', 'Provedor sem chave de API configurada.', { provider: this.name });
    }
  }

  async listModels(timeoutMs: number): Promise<string[]> {
    this.validateConfigured();
    const { text } = await this.request('/models', { method: 'GET', headers: this.headers() }, timeoutMs);
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      throw new AiProviderError('invalid_response', 'Resposta de /models não é um JSON válido.', {
        provider: this.name,
        cause: error,
      });
    }
    const parsed = modelsResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AiProviderError('invalid_response', 'Resposta de /models fora do formato esperado.', {
        provider: this.name,
        cause: parsed.error,
      });
    }
    return [...new Set(parsed.data.data.map((model) => model.id))].sort((a, b) => a.localeCompare(b));
  }

  async chat(request: ProviderChatRequest): Promise<ProviderChatResult> {
    this.validateConfigured();
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      stream: false,
    };
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    if (request.temperature !== undefined) body.temperature = request.temperature;

    const { text, latencyMs } = await this.request(
      '/chat/completions',
      { method: 'POST', headers: this.headers(), body: JSON.stringify(body) },
      request.timeoutMs,
    );

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      throw new AiProviderError('invalid_response', 'Resposta de chat não é um JSON válido.', {
        provider: this.name,
        cause: error,
      });
    }

    const parsed = chatCompletionResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AiProviderError('invalid_response', 'Resposta de chat fora do formato OpenAI esperado.', {
        provider: this.name,
        cause: parsed.error,
      });
    }

    const content = extractContent(parsed.data.choices[0]?.message.content);
    if (!content) {
      throw new AiProviderError('invalid_response', 'O provedor retornou uma resposta vazia.', { provider: this.name });
    }

    const usage: AiUsage | undefined = parsed.data.usage
      ? {
          promptTokens: parsed.data.usage.prompt_tokens ?? 0,
          completionTokens: parsed.data.usage.completion_tokens ?? 0,
          totalTokens: parsed.data.usage.total_tokens ?? 0,
        }
      : undefined;

    return {
      content,
      model: parsed.data.model || request.model,
      latencyMs,
      ...(usage ? { usage } : {}),
    };
  }

  protected headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }
}
