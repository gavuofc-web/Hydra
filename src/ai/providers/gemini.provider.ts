import {
  geminiGenerateContentResponseSchema,
  geminiModelsResponseSchema,
} from '../engine/ai.schemas.js';
import type { AiErrorCategory, AiUsage, ProviderConfig } from '../engine/ai.types.js';
import { parseRetryAfterMs } from './openai-compatible.provider.js';
import {
  AiProviderError,
  type AiProvider,
  type FetchLike,
  type ProviderChatRequest,
  type ProviderChatResult,
} from './provider.interface.js';

interface GeminiErrorBody {
  code?: number;
  message?: string;
  status?: string;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

function normalizeModelId(model: string): string {
  return model.trim().replace(/^models\//, '');
}

function parseGeminiErrorBody(bodyText: string): GeminiErrorBody {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { code?: unknown; message?: unknown; status?: unknown } | string;
      code?: unknown;
      message?: unknown;
      status?: unknown;
    };
    if (typeof parsed.error === 'string') return { message: parsed.error };
    if (parsed.error && typeof parsed.error === 'object') {
      return {
        code: typeof parsed.error.code === 'number' ? parsed.error.code : undefined,
        message: typeof parsed.error.message === 'string' ? parsed.error.message : undefined,
        status: typeof parsed.error.status === 'string' ? parsed.error.status : undefined,
      };
    }
    return {
      code: typeof parsed.code === 'number' ? parsed.code : undefined,
      message: typeof parsed.message === 'string' ? parsed.message : undefined,
      status: typeof parsed.status === 'string' ? parsed.status : undefined,
    };
  } catch {
    return { message: bodyText.trim().slice(0, 300) || undefined };
  }
}

export function classifyGeminiHttpError(status: number, bodyText: string): AiErrorCategory {
  const body = parseGeminiErrorBody(bodyText);
  const fingerprint = `${body.status ?? ''} ${body.message ?? ''}`.toLowerCase();

  if (status === 401 || body.status === 'UNAUTHENTICATED') return 'auth';
  if (status === 402) return 'credits';
  if (status === 403 || body.status === 'PERMISSION_DENIED') {
    return /(quota|credit|billing|balance|payment|insufficient)/.test(fingerprint) ? 'credits' : 'auth';
  }
  if (status === 429 || body.status === 'RESOURCE_EXHAUSTED') {
    return /(quota_exceeded|insufficient_quota|credits?|billing|balance|budget|payment)/.test(fingerprint)
      ? 'credits'
      : 'rate_limit';
  }
  if (status === 408 || status === 504 || body.status === 'DEADLINE_EXCEEDED') return 'timeout';
  if (status >= 500 || body.status === 'UNAVAILABLE') return 'unavailable';
  if (
    status === 400 ||
    status === 404 ||
    status === 409 ||
    status === 413 ||
    status === 422 ||
    body.status === 'INVALID_ARGUMENT' ||
    body.status === 'NOT_FOUND' ||
    body.status === 'FAILED_PRECONDITION'
  ) {
    return 'bad_request';
  }
  return 'unknown';
}

function redactApiKey(message: string, apiKey: string): string {
  let output = message;
  if (apiKey.length >= 6) output = output.split(apiKey).join('[REDACTED]');
  return output
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

function formatGeminiErrorMessage(status: number, bodyText: string, apiKey: string): string {
  const body = parseGeminiErrorBody(bodyText);
  const rawMessage = body.message?.replace(/\s+/g, ' ').trim() || `HTTP ${status}`;
  const redacted = redactApiKey(rawMessage, apiKey);
  return `${redacted.slice(0, 300)} (HTTP ${status})`;
}

function buildGeminiRequestBody(request: ProviderChatRequest): Record<string, unknown> {
  const systemParts: string[] = [];
  const contents: GeminiContent[] = [];

  for (const message of request.messages) {
    if (message.role === 'system') {
      const text = message.content.trim();
      if (text.length > 0) systemParts.push(text);
      continue;
    }
    contents.push({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    });
  }

  const body: Record<string, unknown> = { contents };
  if (systemParts.length > 0) {
    body.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  }

  const generationConfig: Record<string, unknown> = {};
  if (request.maxTokens !== undefined) generationConfig.maxOutputTokens = request.maxTokens;
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  // Força resposta em JSON estruturado para evitar caracteres de controle
  // e garantir que o modelo retorne apenas o objeto JSON solicitado.
  generationConfig.responseMimeType = 'application/json';
  if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;

  return body;
}

function extractGeminiText(parts: GeminiPart[] | undefined): string | null {
  if (!parts || parts.length === 0) return null;
  const text = parts
    .filter((part) => part.thought !== true)
    .map((part) => part.text ?? '')
    .filter((part) => part.length > 0)
    .join('\n')
    .trim();
  return text || null;
}

function toGeminiUsage(response: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
} | undefined): AiUsage | undefined {
  if (!response) return undefined;
  const promptTokens = response.promptTokenCount ?? 0;
  const completionTokens = response.candidatesTokenCount ?? 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: response.totalTokenCount ?? promptTokens + completionTokens,
  };
}

/**
 * Adapter nativo do Google Gemini.
 *
 * Documentação oficial: https://ai.google.dev/api/generate-content
 * Base URL padrão: https://generativelanguage.googleapis.com/v1beta
 * Rota usada: POST /models/{model}:generateContent
 * Autenticação: header x-goog-api-key (a chave não é enviada na URL).
 * Listagem de modelos: GET /models.
 *
 * O modelo vem do perfil configurado em AI_PROFILE_* (gemini:ID_DO_MODELO);
 * GEMINI_MODEL pode ser usado como modelo padrão quando a requisição não informa um.
 */
export class GeminiProvider implements AiProvider {
  readonly name = 'gemini' as const;

  constructor(
    readonly config: ProviderConfig,
    protected readonly fetchImpl: FetchLike = fetch,
  ) {}

  isConfigured(): boolean {
    return this.config.enabled && this.config.apiKey.trim().length > 0 && this.config.baseUrl.trim().length > 0;
  }

  private endpoint(path: string): string {
    return `${this.config.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  private headers(): Record<string, string> {
    return {
      'x-goog-api-key': this.config.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  private validateConfigured(): void {
    if (!this.isConfigured()) {
      throw new AiProviderError('not_configured', 'Provedor sem chave de API configurada.', { provider: this.name });
    }
  }

  private resolveModel(model: string): string {
    const normalized = normalizeModelId(model) || normalizeModelId(this.config.defaultModel ?? '');
    if (!normalized) {
      throw new AiProviderError(
        'bad_request',
        'Nenhum modelo informado para o Google Gemini. Configure gemini:ID_DO_MODELO em AI_PROFILE_* ou GEMINI_MODEL.',
        { provider: this.name },
      );
    }
    return normalized;
  }

  private async request(
    path: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<{ text: string; latencyMs: number }> {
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
        throw new AiProviderError(
          'unavailable',
          `Falha de rede ao contatar o provedor: ${error instanceof Error ? error.message : String(error)}`,
          { provider: this.name, cause: error },
        );
      }

      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        if (controller.signal.aborted) {
          throw new AiProviderError('timeout', `Tempo limite de ${timeoutMs}ms excedido.`, {
            provider: this.name,
            cause: error,
          });
        }
        throw new AiProviderError('unavailable', 'Falha ao ler a resposta do provedor.', {
          provider: this.name,
          cause: error,
        });
      }

      if (!response.ok) {
        const category = classifyGeminiHttpError(response.status, text);
        throw new AiProviderError(category, formatGeminiErrorMessage(response.status, text, this.config.apiKey), {
          provider: this.name,
          statusCode: response.status,
          retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
        });
      }

      return { text, latencyMs: Date.now() - startedAt };
    } finally {
      clearTimeout(timer);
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

    const parsed = geminiModelsResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AiProviderError('invalid_response', 'Resposta de /models fora do formato esperado.', {
        provider: this.name,
        cause: parsed.error,
      });
    }

    const models = parsed.data.models
      .filter(
        (model) =>
          model.supportedGenerationMethods === undefined ||
          model.supportedGenerationMethods.includes('generateContent'),
      )
      .map((model) => normalizeModelId(model.name))
      .filter((model) => model.length > 0);

    return [...new Set(models)].sort((a, b) => a.localeCompare(b));
  }

  async chat(request: ProviderChatRequest): Promise<ProviderChatResult> {
    this.validateConfigured();
    const model = this.resolveModel(request.model);
    const body = buildGeminiRequestBody(request);
    if (Array.isArray(body.contents) && body.contents.length === 0) {
      throw new AiProviderError('bad_request', 'Nenhuma mensagem de usuário/assistente para enviar.', {
        provider: this.name,
      });
    }

    const { text, latencyMs } = await this.request(
      `/models/${encodeURIComponent(model)}:generateContent`,
      { method: 'POST', headers: this.headers(), body: JSON.stringify(body) },
      request.timeoutMs,
    );

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      throw new AiProviderError('invalid_response', 'Resposta do Gemini não é um JSON válido.', {
        provider: this.name,
        cause: error,
      });
    }

    const parsed = geminiGenerateContentResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AiProviderError('invalid_response', 'Resposta do Gemini fora do formato esperado.', {
        provider: this.name,
        cause: parsed.error,
      });
    }

    const candidate = parsed.data.candidates?.[0];
    const content = extractGeminiText(candidate?.content?.parts);
    if (!content) {
      const blockReason = parsed.data.promptFeedback?.blockReason;
      const finishReason = candidate?.finishReason;
      const detail = blockReason
        ? `Resposta bloqueada pelo provedor (${blockReason}).`
        : finishReason && finishReason !== 'STOP'
          ? `Resposta sem conteúdo (finishReason: ${finishReason}).`
          : 'O provedor retornou uma resposta vazia.';
      throw new AiProviderError('invalid_response', detail, { provider: this.name });
    }

    const returnedModel = normalizeModelId(parsed.data.modelVersion ?? '') || model;
    const usage = toGeminiUsage(parsed.data.usageMetadata);
    return {
      content,
      model: returnedModel,
      latencyMs,
      ...(usage ? { usage } : {}),
    };
  }
}
