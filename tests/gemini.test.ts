import { describe, expect, it, vi } from 'vitest';
import { createAiEngine } from '../src/ai/engine/ai-engine.js';
import { AI_PROVIDERS, type ProviderConfig } from '../src/ai/engine/ai.types.js';
import { AiUnavailableError } from '../src/ai/health/fallback-manager.js';
import { GeminiProvider, classifyGeminiHttpError } from '../src/ai/providers/gemini.provider.js';
import {
  AiProviderError,
  type FetchLike,
} from '../src/ai/providers/provider.interface.js';
import { createRuntime } from '../src/app.js';
import {
  describeEnvironment,
  loadEnvironment,
  parseProfileCandidates,
} from '../src/config/environment.js';
import { ConfigurationError } from '../src/utils/errors.js';
import { BASE_ENV, testEnv } from './helpers.js';

const GEMINI_KEY = 'AIza-test-gemini-key-1234567890';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_MODEL = 'gemini-test-model';

const ANALYSIS_JSON = JSON.stringify({
  suspicious: true,
  severity: 'high',
  confidence: 0.9,
  categories: ['golpe'],
  reason: 'Mensagem suspeita de golpe.',
});

const ANALYZE_INPUT = {
  guildName: 'Servidor de teste',
  excerpt: 'Ganhe Nitro grátis clicando neste link suspeito.',
  context: 'Mensagem enviada por conta recém-criada.',
};

function geminiProviderConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    name: 'gemini',
    baseUrl: GEMINI_BASE_URL,
    apiKey: GEMINI_KEY,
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

function geminiChatResponse(
  text: string,
  options: { modelVersion?: string; thought?: string } = {},
): Response {
  const parts = [
    ...(options.thought ? [{ text: options.thought, thought: true }] : []),
    { text },
  ];
  return jsonResponse({
    candidates: [
      {
        content: { role: 'model', parts },
        finishReason: 'STOP',
      },
    ],
    ...(options.modelVersion ? { modelVersion: options.modelVersion } : {}),
    usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 5, totalTokenCount: 12 },
  });
}

interface RecordedCall {
  url: string;
  init?: RequestInit;
  headers: Record<string, string>;
  body: unknown;
}

function recordingFetch(
  responder: (call: { url: string; init?: RequestInit; body: unknown }) => Response | Promise<Response>,
): { fetchImpl: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const rawBody = typeof init?.body === 'string' ? init.body : null;
    const body: unknown = rawBody ? JSON.parse(rawBody) : null;
    const record = {
      url: String(input),
      ...(init ? { init } : {}),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
    };
    calls.push(record);
    return responder({ url: record.url, ...(init ? { init } : {}), body });
  };
  return { fetchImpl, calls };
}

describe('Google Gemini — configuração e registro', () => {
  it('reconhece gemini no registro central, no parser e na validação de ambiente', () => {
    expect(AI_PROVIDERS).toContain('gemini');
    expect(
      parseProfileCandidates('gemini:gemini-test-model', 'automod_analyzer'),
    ).toEqual([
      { provider: 'gemini', model: 'gemini-test-model' },
    ]);

    const env = testEnv({
      GEMINI_API_KEY: GEMINI_KEY,
      GEMINI_MODEL,
      GEMINI_BASE_URL: `${GEMINI_BASE_URL}/`,
    });
    expect(env.ai.providers.gemini).toMatchObject({
      name: 'gemini',
      enabled: true,
      apiKey: GEMINI_KEY,
      baseUrl: GEMINI_BASE_URL,
      defaultModel: GEMINI_MODEL,
    });
    expect(env.GEMINI_API_KEY).toBe(GEMINI_KEY);
    expect(env.GEMINI_MODEL).toBe(GEMINI_MODEL);

    const described = JSON.stringify(describeEnvironment(env));
    expect(described).toContain('gemini');
    expect(described).toContain(GEMINI_MODEL);
    expect(described).not.toContain(GEMINI_KEY);
  });

  it('mantém a validação de formato e provedor duplicado para gemini', () => {
    expect(() => parseProfileCandidates('gemini:', 'automod_analyzer')).toThrow(ConfigurationError);
    expect(() =>
      parseProfileCandidates('gemini:gemini-test-model,gemini:outro-modelo', 'automod_analyzer'),
    ).toThrow(/aparece mais de uma vez/);
    expect(() => parseProfileCandidates('desconhecido:modelo', 'automod_analyzer')).toThrow(
      /Provedor desconhecido/,
    );
  });

  it('registra o adapter Gemini no AI Engine como único provedor', () => {
    const env = testEnv({
      GEMINI_API_KEY: GEMINI_KEY,
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
    });
    const engine = createAiEngine(env.ai);
    const providers = (engine as unknown as { providers: Record<string, unknown> }).providers;
    expect(providers.gemini).toBeInstanceOf(GeminiProvider);
    expect(Object.keys(providers).sort()).toEqual(['gemini', 'groq', 'openrouter']);
    expect(engine.getStatus().providers.map((provider) => provider.provider)).toEqual(
      expect.arrayContaining(['gemini', 'groq', 'openrouter']),
    );
  });

  it('desativa gemini sem chave e mantém o bot funcional quando o provedor não é usado', async () => {
    const env = testEnv({
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
    });
    expect(env.ai.providers.gemini.enabled).toBe(false);
    expect(env.ai.providers.gemini.apiKey).toBe('');
    expect(env.GEMINI_API_KEY).toBeUndefined();

    const fake = recordingFetch(() =>
      jsonResponse({
        model: 'model-n',
        choices: [{ message: { content: ANALYSIS_JSON }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    );
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect(fake.calls).toHaveLength(0);
    const geminiStatus = engine.getStatus().providers.find((provider) => provider.provider === 'gemini');
    expect(geminiStatus).toMatchObject({ enabled: false, configured: false, state: 'disabled' });
  });

  it('retorna erro controlado quando o perfil só tem gemini sem chave', async () => {
    const env = testEnv({
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
    });
    const fetchImpl = vi.fn() as unknown as FetchLike;
    const engine = createAiEngine(env.ai, { fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect((error as AiUnavailableError).attempts).toEqual([
      {
        provider: 'gemini',
        model: GEMINI_MODEL,
        outcome: 'skipped',
        category: 'not_configured',
      },
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('inicializa o bot com Gemini configurado e persiste só metadados', async () => {
    const env = testEnv({
      GEMINI_API_KEY: GEMINI_KEY,
      GEMINI_MODEL,
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
      AI_PROFILE_EMBED_GENERATOR: `gemini:${GEMINI_MODEL}`,
    });
    const runtime = createRuntime(env);
    try {
      const status = runtime.ctx.ai.getStatus();
      expect(status.providers.find((provider) => provider.provider === 'gemini')).toMatchObject({
        enabled: true,
        configured: true,
        baseUrl: GEMINI_BASE_URL,
      });
      expect(status.profiles).toHaveLength(2);
      expect(status.profiles.every((profile) => profile.available)).toBe(true);

      const geminiRow = runtime.ctx.aiState.findProvider('gemini');
      expect(geminiRow).toMatchObject({
        name: 'gemini',
        enabled: 1,
        base_url: GEMINI_BASE_URL,
        default_model: GEMINI_MODEL,
      });
      const serialized = JSON.stringify(runtime.ctx.aiState.listProviders());
      expect(serialized).not.toContain(GEMINI_KEY);
    } finally {
      runtime.ctx.db.close();
      await runtime.client.destroy().catch(() => undefined);
    }
  });

  it('aceita uma configuração usando somente Gemini', () => {
    const env = loadEnvironment({
      ...BASE_ENV,
      GEMINI_API_KEY: GEMINI_KEY,
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
    });
    expect(env.ai.providers.gemini.enabled).toBe(true);
    expect(env.ai.profiles.automod_analyzer.candidates).toEqual([
      { provider: 'gemini', model: GEMINI_MODEL },
    ]);
  });
});

describe('GeminiProvider — API nativa generateContent', () => {
  it('usa endpoint nativo, autenticação x-goog-api-key e não coloca a chave na URL', async () => {
    const { fetchImpl, calls } = recordingFetch(() =>
      geminiChatResponse(ANALYSIS_JSON, { modelVersion: `models/${GEMINI_MODEL}` }),
    );
    const provider = new GeminiProvider(geminiProviderConfig(), fetchImpl);
    const result = await provider.chat({
      model: `models/${GEMINI_MODEL}`,
      messages: [
        { role: 'system', content: 'Regra do sistema 1.' },
        { role: 'system', content: 'Regra do sistema 2.' },
        { role: 'user', content: 'Olá' },
        { role: 'assistant', content: 'Resposta anterior' },
        { role: 'user', content: 'Próxima pergunta' },
      ],
      maxTokens: 120,
      temperature: 0.3,
      timeoutMs: 2_000,
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${GEMINI_BASE_URL}/models/${GEMINI_MODEL}:generateContent`);
    expect(call.url).not.toContain(GEMINI_KEY);
    expect(call.init?.method).toBe('POST');
    expect(call.headers['x-goog-api-key']).toBe(GEMINI_KEY);
    expect(call.headers.Authorization).toBeUndefined();
    expect(call.headers['Content-Type']).toBe('application/json');

    const body = call.body as {
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      systemInstruction?: { parts: Array<{ text: string }> };
      generationConfig?: { maxOutputTokens?: number; temperature?: number };
      model?: string;
    };
    expect(body.model).toBeUndefined();
    expect(body.systemInstruction).toEqual({
      parts: [{ text: 'Regra do sistema 1.\n\nRegra do sistema 2.' }],
    });
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Olá' }] },
      { role: 'model', parts: [{ text: 'Resposta anterior' }] },
      { role: 'user', parts: [{ text: 'Próxima pergunta' }] },
    ]);
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 120,
      temperature: 0.3,
      responseMimeType: 'application/json',
    });

    expect(result.content).toBe(ANALYSIS_JSON);
    expect(result.model).toBe(GEMINI_MODEL);
    expect(result.usage).toEqual({ promptTokens: 7, completionTokens: 5, totalTokens: 12 });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('normaliza múltiplas partes de texto, ignora partes de raciocínio e mapeia usage', async () => {
    const provider = new GeminiProvider(
      geminiProviderConfig(),
      async () =>
        jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { text: 'Raciocínio interno', thought: true },
                  { text: 'Olá' },
                  { text: 'mundo' },
                ],
              },
              finishReason: 'STOP',
            },
          ],
          modelVersion: GEMINI_MODEL,
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
        }),
    );
    const result = await provider.chat({
      model: GEMINI_MODEL,
      messages: [{ role: 'user', content: 'oi' }],
      timeoutMs: 1_000,
    });
    expect(result.content).toBe('Olá\nmundo');
    expect(result.model).toBe(GEMINI_MODEL);
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 3, totalTokens: 13 });
  });

  it('utiliza defaultModel (GEMINI_MODEL) apenas quando a requisição não informa modelo', async () => {
    const { fetchImpl, calls } = recordingFetch(() => geminiChatResponse('ok'));
    const provider = new GeminiProvider(
      geminiProviderConfig({ defaultModel: 'gemini-default-test' }),
      fetchImpl,
    );
    await provider.chat({ model: '', messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 });
    expect(calls[0]?.url).toBe(`${GEMINI_BASE_URL}/models/gemini-default-test:generateContent`);

    const withoutModel = new GeminiProvider(geminiProviderConfig(), fetchImpl);
    await expect(
      withoutModel.chat({ model: '', messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ category: 'bad_request' });
  });

  it('lista modelos do Gemini filtrando os que suportam generateContent', async () => {
    const { fetchImpl, calls } = recordingFetch(() =>
      jsonResponse({
        models: [
          { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding-a', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent'] },
        ],
      }),
    );
    const provider = new GeminiProvider(geminiProviderConfig(), fetchImpl);
    await expect(provider.listModels(1_000)).resolves.toEqual(['gemini-a', 'gemini-b']);
    expect(calls[0]?.url).toBe(`${GEMINI_BASE_URL}/models`);
    expect(calls[0]?.init?.method).toBe('GET');
    expect(calls[0]?.headers['x-goog-api-key']).toBe(GEMINI_KEY);
  });

  it('marca provedor sem chave como não configurado e não chama a rede', async () => {
    const fetchImpl = vi.fn() as unknown as FetchLike;
    const provider = new GeminiProvider(
      geminiProviderConfig({ apiKey: '', enabled: false }),
      fetchImpl,
    );
    expect(provider.isConfigured()).toBe(false);
    await expect(
      provider.chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ category: 'not_configured' });
    await expect(provider.listModels(1_000)).rejects.toMatchObject({ category: 'not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('GeminiProvider — tratamento de erros', () => {
  it('classifica erros HTTP do Google e redige a chave de API', async () => {
    const cases: Array<{ status: number; statusText: string; message: string; expected: string }> = [
      { status: 401, statusText: 'UNAUTHENTICATED', message: `invalid key ${GEMINI_KEY}`, expected: 'auth' },
      { status: 403, statusText: 'PERMISSION_DENIED', message: 'API key not valid for this project', expected: 'auth' },
      { status: 403, statusText: 'PERMISSION_DENIED', message: 'billing account quota exhausted', expected: 'credits' },
      { status: 429, statusText: 'RESOURCE_EXHAUSTED', message: 'too many requests', expected: 'rate_limit' },
      { status: 429, statusText: 'RESOURCE_EXHAUSTED', message: 'quota exceeded, check billing', expected: 'credits' },
      { status: 400, statusText: 'INVALID_ARGUMENT', message: 'model not found', expected: 'bad_request' },
      { status: 404, statusText: 'NOT_FOUND', message: 'model not found', expected: 'bad_request' },
      { status: 500, statusText: 'INTERNAL', message: 'internal error', expected: 'unavailable' },
      { status: 503, statusText: 'UNAVAILABLE', message: 'service unavailable', expected: 'unavailable' },
    ];

    for (const testCase of cases) {
      const body = JSON.stringify({
        error: { code: testCase.status, status: testCase.statusText, message: testCase.message },
      });
      expect(classifyGeminiHttpError(testCase.status, body)).toBe(testCase.expected);

      const provider = new GeminiProvider(
        geminiProviderConfig(),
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
      if (testCase.status === 429) expect(providerError.retryAfterMs).toBe(2_000);
    }
  });

  it('trata JSON inválido, schema inválido, resposta vazia e bloqueio de segurança', async () => {
    const invalidJson = new GeminiProvider(
      geminiProviderConfig(),
      async () => new Response('não é json', { status: 200 }),
    );
    await expect(
      invalidJson.chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ category: 'invalid_response' });
    await expect(invalidJson.listModels(1_000)).rejects.toMatchObject({ category: 'invalid_response' });

    const wrongSchema = new GeminiProvider(
      geminiProviderConfig(),
      async () => jsonResponse({ candidates: 'formato-errado' }),
    );
    await expect(
      wrongSchema.chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ category: 'invalid_response' });

    const emptyContent = new GeminiProvider(
      geminiProviderConfig(),
      async () => jsonResponse({ candidates: [{ content: { parts: [{ text: '   ' }] } }] }),
    );
    await expect(
      emptyContent.chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({ category: 'invalid_response' });

    const blocked = new GeminiProvider(
      geminiProviderConfig(),
      async () => jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }),
    );
    await expect(
      blocked.chat({ model: GEMINI_MODEL, messages: [{ role: 'user', content: 'oi' }], timeoutMs: 1_000 }),
    ).rejects.toMatchObject({
      category: 'invalid_response',
      message: expect.stringContaining('SAFETY'),
    });

    const invalidModels = new GeminiProvider(
      geminiProviderConfig(),
      async () => jsonResponse({ data: [] }),
    );
    await expect(invalidModels.listModels(1_000)).rejects.toMatchObject({ category: 'invalid_response' });
  });

  it('aborta requisição acima do timeout e converte falha de rede em unavailable', async () => {
    const hangingFetch: FetchLike = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const timeoutProvider = new GeminiProvider(geminiProviderConfig(), hangingFetch);
    const started = Date.now();
    await expect(
      timeoutProvider.chat({
        model: GEMINI_MODEL,
        messages: [{ role: 'user', content: 'oi' }],
        timeoutMs: 25,
      }),
    ).rejects.toMatchObject({ category: 'timeout' });
    expect(Date.now() - started).toBeLessThan(1_000);

    const networkProvider = new GeminiProvider(geminiProviderConfig(), async () => {
      throw new TypeError('fetch failed');
    });
    await expect(
      networkProvider.chat({
        model: GEMINI_MODEL,
        messages: [{ role: 'user', content: 'oi' }],
        timeoutMs: 1_000,
      }),
    ).rejects.toMatchObject({ category: 'unavailable' });
  });
});

describe('Gemini como único provedor — fallback determinístico', () => {
  it('quando Gemini falha retorna AiUnavailableError controlado sem cair em outro provedor', async () => {
    const env = testEnv({
      GEMINI_API_KEY: GEMINI_KEY,
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
      AI_MAX_ATTEMPTS: '1',
    });
    const responses = [
      jsonResponse({ error: { code: 503, status: 'UNAVAILABLE', message: 'service unavailable' } }, 503),
    ];
    let index = 0;
    const { fetchImpl } = recordingFetch(() => {
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (!next) throw new Error('Sem resposta mockada');
      return next;
    });

    const engine = createAiEngine(env.ai, { fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    const attempts = (error as AiUnavailableError).attempts;
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      provider: 'gemini',
      outcome: 'failed',
      category: 'unavailable',
    });

    const status = engine.getStatus();
    expect(status.providers.find((provider) => provider.provider === 'gemini')).toMatchObject({
      state: 'degraded',
      failures: 1,
      lastErrorCategory: 'unavailable',
    });
  });

  it('quando Gemini está indisponível, o bot continua funcionando (não derruba)', async () => {
    const env = testEnv({
      GEMINI_API_KEY: GEMINI_KEY,
      AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
    });
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('network error')) as unknown as FetchLike;
    const engine = createAiEngine(env.ai, { fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    // O bot não derruba: o erro é capturado e retornado como AiUnavailableError
    expect((error as AiUnavailableError).profile).toBe('automod_analyzer');
  });
});
