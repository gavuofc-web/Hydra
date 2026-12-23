import { describe, expect, it, vi } from 'vitest';
import { GeminiProvider } from '../src/ai/providers/gemini.provider.js';
import {
  AiProviderError,
  type FetchLike,
} from '../src/ai/providers/provider.interface.js';
import {
  parseRetryAfterMs,
} from '../src/ai/providers/openai-compatible.provider.js';
import { CircuitBreaker } from '../src/ai/health/circuit-breaker.js';
import { classifyGeminiHttpError } from '../src/ai/providers/gemini.provider.js';
import type { ProviderConfig } from '../src/ai/engine/ai.types.js';

function providerConfig(name: ProviderConfig['name'], overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    name,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'AIza-test-key-1234567890',
    enabled: true,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('GeminiProvider — API nativa generateContent', () => {
  const GEMINI_KEY = 'AIza-test-gemini-key-1234567890';
  const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
  const GEMINI_MODEL = 'gemini-test-model';

  function geminiConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
    return {
      name: 'gemini',
      baseUrl: GEMINI_BASE_URL,
      apiKey: GEMINI_KEY,
      enabled: true,
      ...overrides,
    };
  }

  function geminiChatResponse(text: string): Response {
    return jsonResponse({
      candidates: [
        {
          content: { role: 'model', parts: [{ text }] },
          finishReason: 'STOP',
        },
      ],
      modelVersion: GEMINI_MODEL,
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 5, totalTokenCount: 12 },
    });
  }

  it('usa endpoint nativo, autenticação x-goog-api-key e não coloca a chave na URL', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch: FetchLike = async (input, init) => {
      calls.push({ url: String(input), init });
      return geminiChatResponse('resposta teste');
    };
    const provider = new GeminiProvider(geminiConfig(), fakeFetch);
    const result = await provider.chat({
      model: GEMINI_MODEL,
      messages: [{ role: 'user', content: 'Olá' }],
      timeoutMs: 2_000,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${GEMINI_BASE_URL}/models/${GEMINI_MODEL}:generateContent`);
    expect(calls[0]?.url).not.toContain(GEMINI_KEY);
    expect(calls[0]?.init?.method).toBe('POST');
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe(GEMINI_KEY);
    expect(headers.Authorization).toBeUndefined();

    expect(result.content).toBe('resposta teste');
    expect(result.model).toBe(GEMINI_MODEL);
  });

  it('classifica erros HTTP do Google e redige a chave de API', async () => {
    const cases: Array<{ status: number; statusText: string; message: string; expected: string }> = [
      { status: 401, statusText: 'UNAUTHENTICATED', message: `invalid key ${GEMINI_KEY}`, expected: 'auth' },
      { status: 403, statusText: 'PERMISSION_DENIED', message: 'billing account quota exhausted', expected: 'credits' },
      { status: 429, statusText: 'RESOURCE_EXHAUSTED', message: 'too many requests', expected: 'rate_limit' },
      { status: 400, statusText: 'INVALID_ARGUMENT', message: 'model not found', expected: 'bad_request' },
      { status: 500, statusText: 'INTERNAL', message: 'internal error', expected: 'unavailable' },
    ];

    for (const testCase of cases) {
      const body = JSON.stringify({
        error: { code: testCase.status, status: testCase.statusText, message: testCase.message },
      });
      expect(classifyGeminiHttpError(testCase.status, body)).toBe(testCase.expected);

      const provider = new GeminiProvider(
        geminiConfig(),
        async () => new Response(body, { status: testCase.status, headers: { 'retry-after': '2' } }),
      );
      const error = await provider
        .chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 })
        .then(() => null)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AiProviderError);
      const providerError = error as AiProviderError;
      expect(providerError.category).toBe(testCase.expected);
      expect(providerError.statusCode).toBe(testCase.status);
      expect(providerError.message).not.toContain(GEMINI_KEY);
    }
  });

  it('marca provedor sem chave como não configurado e não chama a rede', async () => {
    const fetchImpl = vi.fn() as unknown as FetchLike;
    const provider = new GeminiProvider(
      geminiConfig({ apiKey: '', enabled: false }),
      fetchImpl,
    );
    expect(provider.isConfigured()).toBe(false);
    await expect(
      provider.chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ category: 'not_configured' });
    await expect(provider.listModels(1_000)).rejects.toMatchObject({ category: 'not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('expõe o adapter com seu nome e configuração própria', async () => {
    const calls: string[] = [];
    const fakeFetch: FetchLike = async (input) => {
      calls.push(String(input));
      return jsonResponse({ models: [{ name: 'models/gemini-1.5-flash', supportedGenerationMethods: ['generateContent'] }] });
    };
    const providers = [
      new GeminiProvider(
        providerConfig('gemini', { baseUrl: GEMINI_BASE_URL }),
        fakeFetch,
      ),
    ];
    expect(providers.map((provider) => provider.name)).toEqual(['gemini']);
    const models = await providers[0]!.listModels(1_000);
    expect(models).toEqual(['gemini-1.5-flash']);
    expect(calls).toEqual([
      `${GEMINI_BASE_URL}/models`,
    ]);
  });
});

describe('Utilitários compartilhados', () => {
  it('interpreta Retry-After em segundos e data HTTP', () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs('3')).toBe(3_000);
    expect(parseRetryAfterMs('999999')).toBe(86_400_000);
    const now = Date.parse('2026-01-01T00:00:00.000Z');
    expect(parseRetryAfterMs('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5_000);
    expect(parseRetryAfterMs('data inválida', now)).toBeUndefined();
  });
});

describe('CircuitBreaker', () => {
  it('abre após o limite, permite uma tentativa half-open e fecha no sucesso', () => {
    const breaker = new CircuitBreaker(2, 1_000);
    expect(breaker.canAttempt(0)).toBe(true);
    breaker.onFailure(0);
    expect(breaker.snapshot()).toMatchObject({ state: 'closed', consecutiveFailures: 1 });
    breaker.onFailure(0);
    expect(breaker.snapshot().state).toBe('open');
    expect(breaker.snapshot().openedUntil).toBe(1_000);
    expect(breaker.canAttempt(999)).toBe(false);
    expect(breaker.canAttempt(1_000)).toBe(true);
    expect(breaker.snapshot().state).toBe('half_open');
    expect(breaker.canAttempt(1_000)).toBe(false);
    breaker.onSuccess();
    expect(breaker.snapshot()).toMatchObject({ state: 'closed', consecutiveFailures: 0, openedUntil: null });
  });

  it('reabre quando a tentativa half-open falha', () => {
    const breaker = new CircuitBreaker(1, 500);
    breaker.onFailure(100);
    expect(breaker.canAttempt(599)).toBe(false);
    expect(breaker.canAttempt(600)).toBe(true);
    breaker.onFailure(600);
    expect(breaker.snapshot().state).toBe('open');
    expect(breaker.snapshot().openedUntil).toBe(1_100);
  });
});
