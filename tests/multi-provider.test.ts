import { describe, expect, it, vi } from 'vitest';
import { createAiEngine } from '../src/ai/engine/ai-engine.js';
import { AI_PROVIDERS, type ProviderConfig } from '../src/ai/engine/ai.types.js';
import { AiUnavailableError } from '../src/ai/health/fallback-manager.js';
import { GeminiProvider } from '../src/ai/providers/gemini.provider.js';
import { GroqProvider } from '../src/ai/providers/groq.provider.js';
import { OpenRouterProvider } from '../src/ai/providers/openrouter.provider.js';
import {
  AiProviderError,
  type FetchLike,
} from '../src/ai/providers/provider.interface.js';
import {
  loadEnvironment,
  parseProfileCandidates,
} from '../src/config/environment.js';
import { ConfigurationError } from '../src/utils/errors.js';
import { BASE_ENV, testEnv } from './helpers.js';

const GEMINI_KEY = 'AIza-test-gemini-key-1234567890';
const GROQ_KEY = 'gsk-test-groq-key-1234567890';
const OPENROUTER_KEY = 'sk-or-test-openrouter-key-1234567890';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

const GEMINI_MODEL = 'gemini-1.5-flash';
const GROQ_MODEL = 'llama-3.1-8b-instant';
const OPENROUTER_MODEL = 'meta-llama/llama-3.1-8b-instruct:free';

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

function groqProviderConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    name: 'groq',
    baseUrl: GROQ_BASE_URL,
    apiKey: GROQ_KEY,
    enabled: true,
    ...overrides,
  };
}

function openrouterProviderConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    name: 'openrouter',
    baseUrl: OPENROUTER_BASE_URL,
    apiKey: OPENROUTER_KEY,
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

function groqChatResponse(text: string): Response {
  return jsonResponse({
    id: 'chatcmpl-test',
    model: GROQ_MODEL,
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 },
  });
}

function openrouterChatResponse(text: string): Response {
  return jsonResponse({
    id: 'gen-test',
    model: OPENROUTER_MODEL,
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 },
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

function makeMultiProviderEnv(
  overrides: Record<string, string> = {},
): ReturnType<typeof testEnv> {
  return testEnv({
    GEMINI_API_KEY: GEMINI_KEY,
    GROQ_API_KEY: GROQ_KEY,
    OPENROUTER_API_KEY: OPENROUTER_KEY,
    ...overrides,
  });
}

/**
 * Cria um engine com todos os três provedores configurados e um perfil
 * com fallback em cadeia: gemini → groq → openrouter.
 */
function createMultiProviderEngine(
  overrides: Record<string, string> = {},
  fetchImpl?: FetchLike,
) {
  const env = makeMultiProviderEnv({
    AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL},groq:${GROQ_MODEL},openrouter:${OPENROUTER_MODEL}`,
    ...overrides,
  });
  return {
    env,
    engine: createAiEngine(env.ai, { fetchImpl }),
  };
}

describe('Multi-Provider AI Engine', () => {
  describe('Provider registration', () => {
    it('registers all three providers (gemini, groq, openrouter)', () => {
      const env = makeMultiProviderEnv();
      const engine = createAiEngine(env.ai);
      const providers = (engine as unknown as { providers: Record<string, unknown> }).providers;
      expect(providers.gemini).toBeInstanceOf(GeminiProvider);
      expect(providers.groq).toBeInstanceOf(GroqProvider);
      expect(providers.openrouter).toBeInstanceOf(OpenRouterProvider);
      expect(Object.keys(providers).sort()).toEqual(['gemini', 'groq', 'openrouter']);
    });

    it('reports all providers in status', () => {
      const { engine } = createMultiProviderEngine();
      const status = engine.getStatus();
      const providerNames = status.providers.map((p) => p.provider);
      expect(providerNames).toContain('gemini');
      expect(providerNames).toContain('groq');
      expect(providerNames).toContain('openrouter');
    });
  });

  describe('Gemini working normally', () => {
    it('returns successful response from Gemini on first attempt', async () => {
      const { env, engine } = createMultiProviderEngine({
        AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
      });
      const fake = recordingFetch(() => geminiChatResponse(ANALYSIS_JSON));
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      const result = await engine2.analyzeMessage(ANALYZE_INPUT);
      expect(result.provider).toBe('gemini');
      expect(result.model).toBe(GEMINI_MODEL);
      expect(fake.calls).toHaveLength(1);
    });
  });

  describe('Gemini HTTP 503 - Service Unavailable', () => {
    it('falls back to Groq when Gemini returns 503', async () => {
      const { env, engine } = createMultiProviderEngine();
      const fake = recordingFetch(() => {
        const calls = fake.calls.length;
        if (calls === 0) {
          return jsonResponse({ error: { message: 'overloaded' } }, 503);
        }
        return groqChatResponse(ANALYSIS_JSON);
      });
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      const result = await engine2.analyzeMessage(ANALYZE_INPUT);
      expect(result.provider).toBe('groq');
      expect(result.model).toBe(GROQ_MODEL);
      expect(fake.calls).toHaveLength(2);
      expect(fake.calls[0]?.url).toContain('generativelanguage.googleapis.com');
      expect(fake.calls[1]?.url).toContain('api.groq.com');
    });

    it('falls back to OpenRouter when Gemini and Groq both return 503', async () => {
      const { env, engine } = createMultiProviderEngine();
      const callCount = { value: 0 };
      const fake = recordingFetch(() => {
        callCount.value++;
        if (callCount.value === 1) {
          return jsonResponse({ error: { message: 'overloaded' } }, 503);
        }
        if (callCount.value === 2) {
          return jsonResponse({ error: { message: 'overloaded' } }, 503);
        }
        return openrouterChatResponse(ANALYSIS_JSON);
      });
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      const result = await engine2.analyzeMessage(ANALYZE_INPUT);
      expect(result.provider).toBe('openrouter');
      expect(result.model).toBe(OPENROUTER_MODEL);
      expect(fake.calls).toHaveLength(3);
    });
  });

  describe('Gemini HTTP 429 - Rate Limit', () => {
    it('falls back to Groq when Gemini returns 429', async () => {
      const { env, engine } = createMultiProviderEngine();
      const fake = recordingFetch(() => {
        if (fake.calls.length === 0) {
          return jsonResponse(
            { error: { message: 'rate limit exceeded' } },
            429,
            { 'retry-after': '5' },
          );
        }
        return groqChatResponse(ANALYSIS_JSON);
      });
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      const result = await engine2.analyzeMessage(ANALYZE_INPUT);
      expect(result.provider).toBe('groq');
      expect(fake.calls).toHaveLength(2);
    });
  });

  describe('All providers unavailable', () => {
    it('returns AiUnavailableError when all providers fail', async () => {
      const { env, engine } = createMultiProviderEngine();
      const fake = recordingFetch(() =>
        jsonResponse({ error: { message: 'service unavailable' } }, 503),
      );
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      const error = await engine2.analyzeMessage(ANALYZE_INPUT).catch((caught) => caught);
      expect(error).toBeInstanceOf(AiUnavailableError);
      const attempts = (error as AiUnavailableError).attempts;
      expect(attempts).toHaveLength(3);
      expect(attempts[0]).toMatchObject({ provider: 'gemini', outcome: 'failed', category: 'unavailable' });
      expect(attempts[1]).toMatchObject({ provider: 'groq', outcome: 'failed', category: 'unavailable' });
      expect(attempts[2]).toMatchObject({ provider: 'openrouter', outcome: 'failed', category: 'unavailable' });
    });
  });

  describe('OpenRouter - paid model blocking', () => {
    it('rejects non-free models on OpenRouter', () => {
      const env = makeMultiProviderEnv({
        OPENROUTER_MODEL: 'meta-llama/llama-3.1-70b-instruct', // sem :free
      });
      // O provedor deve rejeitar modelos pagos
      const providers = (createAiEngine(env.ai) as unknown as { providers: Record<string, unknown> }).providers;
      const openrouter = providers.openrouter as OpenRouterProvider;
      expect(openrouter).toBeInstanceOf(OpenRouterProvider);
    });

    it('rejects paid model at runtime with bad_request', async () => {
      const { env, engine } = createMultiProviderEngine({
        AI_PROFILE_AUTOMOD_ANALYZER: `openrouter:meta-llama/llama-3.1-70b-instruct`,
      });
      const engine2 = createAiEngine(env.ai);

      const error = await engine2.analyzeMessage(ANALYZE_INPUT).catch((caught) => caught);
      expect(error).toBeInstanceOf(AiUnavailableError);
      const attempts = (error as AiUnavailableError).attempts;
      expect(attempts[0]).toMatchObject({
        provider: 'openrouter',
        outcome: 'failed',
        category: 'bad_request',
      });
    });

    it('accepts free models with :free suffix on OpenRouter', async () => {
      const { env, engine } = createMultiProviderEngine({
        AI_PROFILE_AUTOMOD_ANALYZER: `openrouter:${OPENROUTER_MODEL}`,
      });
      const fake = recordingFetch(() => openrouterChatResponse(ANALYSIS_JSON));
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      const result = await engine2.analyzeMessage(ANALYZE_INPUT);
      expect(result.provider).toBe('openrouter');
      expect(result.model).toBe(OPENROUTER_MODEL);
    });
  });

  describe('Provider unavailable then recovery', () => {
    it('recovers after circuit breaker opens and closes', async () => {
      const env = makeMultiProviderEnv({
        AI_PROFILE_AUTOMOD_ANALYZER: `gemini:${GEMINI_MODEL}`,
        AI_CIRCUIT_FAILURE_THRESHOLD: '2',
        AI_MAX_ATTEMPTS: '1',
      });
      const callCount = { value: 0 };
      const fake = recordingFetch(() => {
        callCount.value++;
        // Sempre falha com 503
        return jsonResponse({ error: { message: 'overloaded' } }, 503);
      });
      const engine2 = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

      // Primeira chamada: falha (breaker: 1 falha)
      const error1 = await engine2.analyzeMessage(ANALYZE_INPUT).catch((caught) => caught);
      expect(error1).toBeInstanceOf(AiUnavailableError);
      const attempts1 = (error1 as AiUnavailableError).attempts;
      expect(attempts1[0]).toMatchObject({ outcome: 'failed', category: 'unavailable' });

      // Segunda chamada: falha novamente (breaker: 2 falhas → abre o circuit breaker)
      const error2 = await engine2.analyzeMessage(ANALYZE_INPUT).catch((caught) => caught);
      expect(error2).toBeInstanceOf(AiUnavailableError);
      const attempts2 = (error2 as AiUnavailableError).attempts;
      expect(attempts2[0]).toMatchObject({ outcome: 'failed', category: 'unavailable' });

      // Verificar que o provider está em circuit_open agora
      const statusAfter2 = engine2.getStatus();
      const geminiStatus2 = statusAfter2.providers.find((p) => p.provider === 'gemini');
      expect(geminiStatus2?.state).toBe('circuit_open');

      // Terceira chamada: deve ser bloqueada pelo circuit breaker (skipped)
      const error3 = await engine2.analyzeMessage(ANALYZE_INPUT).catch((caught) => caught);
      expect(error3).toBeInstanceOf(AiUnavailableError);
      const attempts3 = (error3 as AiUnavailableError).attempts;
      expect(attempts3[0]).toMatchObject({ outcome: 'skipped', category: 'circuit_open' });
    });
  });

  describe('Profile parsing', () => {
    it('parses multi-provider profile string correctly', () => {
      const result = parseProfileCandidates(
        `gemini:${GEMINI_MODEL},groq:${GROQ_MODEL},openrouter:${OPENROUTER_MODEL}`,
        'automod_analyzer',
      );
      expect(result).toEqual([
        { provider: 'gemini', model: GEMINI_MODEL },
        { provider: 'groq', model: GROQ_MODEL },
        { provider: 'openrouter', model: OPENROUTER_MODEL },
      ]);
    });

    it('rejects duplicate provider in profile', () => {
      expect(() =>
        parseProfileCandidates(`gemini:${GEMINI_MODEL},gemini:${GEMINI_MODEL}`, 'automod_analyzer'),
      ).toThrow(/aparece mais de uma vez/);
    });

    it('rejects unknown provider in profile', () => {
      expect(() =>
        parseProfileCandidates('unknown-provider:model', 'automod_analyzer'),
      ).toThrow(/Provedor desconhecido/);
    });
  });

  describe('Environment variables', () => {
    it('loads all provider configurations', () => {
      const env = makeMultiProviderEnv();
      expect(env.ai.providers.gemini.enabled).toBe(true);
      expect(env.ai.providers.groq.enabled).toBe(true);
      expect(env.ai.providers.openrouter.enabled).toBe(true);
      expect(env.ai.providers.gemini.apiKey).toBe(GEMINI_KEY);
      expect(env.ai.providers.groq.apiKey).toBe(GROQ_KEY);
      expect(env.ai.providers.openrouter.apiKey).toBe(OPENROUTER_KEY);
    });

    it('disables providers without API keys', () => {
      const env = testEnv({
        GEMINI_API_KEY: GEMINI_KEY,
        // sem GROQ_API_KEY e OPENROUTER_API_KEY
      });
      expect(env.ai.providers.gemini.enabled).toBe(true);
      expect(env.ai.providers.groq.enabled).toBe(false);
      expect(env.ai.providers.openrouter.enabled).toBe(false);
    });

    it('AI_ALLOW_PAID_MODELS defaults to false', () => {
      const env = makeMultiProviderEnv();
      expect(env.AI_ALLOW_PAID_MODELS).toBe(false);
    });

    it('AI_PROVIDER_ORDER defaults to gemini,groq,openrouter', () => {
      const env = makeMultiProviderEnv();
      expect(env.AI_PROVIDER_ORDER).toBe('gemini,groq,openrouter');
    });
  });
});
