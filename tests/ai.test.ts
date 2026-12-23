import { describe, expect, it, vi } from 'vitest';
import {
  loadEnvironment,
  parseProfileCandidates,
  describeEnvironment,
  parseIdList,
} from '../src/config/environment.js';
import { createAiEngine } from '../src/ai/engine/ai-engine.js';
import { AiStateRepository } from '../src/ai/engine/ai-state.repository.js';
import { AiUnavailableError } from '../src/ai/health/fallback-manager.js';
import { ProviderHealthRegistry } from '../src/ai/health/provider-health.js';
import { AiProviderError, type FetchLike } from '../src/ai/providers/provider.interface.js';
import { Database } from '../src/database/database.js';
import { ConfigurationError } from '../src/utils/errors.js';
import { parseJsonFromModelText } from '../src/ai/engine/ai.schemas.js';
import { z } from 'zod';
import {
  AUTOMOD_ANALYZER_SYSTEM_PROMPT,
  buildAutomodAnalyzerMessages,
  parseAutomodAnalysis,
} from '../src/ai/profiles/automod-analyzer.js';
import {
  EMBED_GENERATOR_SYSTEM_PROMPT,
  buildEmbedGeneratorMessages,
  parseEmbedCopy,
} from '../src/ai/profiles/embed-generator.js';
import { BASE_ENV, createTestServices, testEnv } from './helpers.js';

function completion(content: string, model?: string, usage = { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 }) {
  return new Response(
    JSON.stringify({
      ...(model ? { model } : {}),
      choices: [{ message: { content } }],
      usage,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function errorResponse(status: number, message = 'erro') {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function geminiCompletion(content: string, model?: string): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text: content }] }, finishReason: 'STOP' }],
      ...(model ? { modelVersion: model } : {}),
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const ANALYSIS_JSON = JSON.stringify({
  suspicious: true,
  severity: 'high',
  confidence: 0.9,
  categories: ['golpe'],
  reason: 'Mensagem suspeita de golpe.',
});

function sequenceFetch(responses: Array<Response | (() => Response)>): {
  fetchImpl: FetchLike;
  calls: Array<{ url: string; body: unknown; headers: Record<string, string> }>;
} {
  const calls: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];
  let index = 0;
  const fetchImpl: FetchLike = async (input, init) => {
    const rawBody = typeof init?.body === 'string' ? init.body : null;
    calls.push({
      url: String(input),
      body: rawBody ? JSON.parse(rawBody) : null,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (!next) throw new Error('Sem resposta mockada');
    return typeof next === 'function' ? next() : next;
  };
  return { fetchImpl, calls };
}

const ANALYZE_INPUT = {
  guildName: 'Servidor de teste',
  excerpt: 'Ganhe Nitro grátis clicando neste link suspeito.',
  context: 'Mensagem enviada por conta recém-criada.',
};

describe('Configuração e seleção de IA pelo usuário', () => {
  it('sem chaves/perfis, provedores ficam desativados e perfis sem candidatos', () => {
    const env = testEnv();
    expect(env.ai.providers.gemini.enabled).toBe(false);
    for (const profile of Object.values(env.ai.profiles)) {
      expect(profile.candidates).toEqual([]);
    }
    const engine = createAiEngine(env.ai);
    const status = engine.getStatus();
    expect(status.providers.every((provider) => provider.state === 'disabled')).toBe(true);
    expect(status.profiles.every((profile) => profile.available === false)).toBe(true);
  });

  it('habilita somente provedores com chave e nunca expõe segredos', () => {
    const env = testEnv({
      GEMINI_API_KEY: 'gemini-secret-value-123456',
      AI_PROFILE_AUTOMOD_ANALYZER: 'gemini:auto',
    });
    expect(env.ai.providers.gemini.enabled).toBe(true);
    const described = JSON.stringify(describeEnvironment(env));
    expect(described).not.toContain('gemini-secret-value-123456');
    expect(described).toContain('gemini');
  });

  it('interpreta cadeias provider:model na ordem de prioridade', () => {
    expect(
      parseProfileCandidates(
        'gemini:gemini-1.5-flash',
        'automod_analyzer',
      ),
    ).toEqual([
      { provider: 'gemini', model: 'gemini-1.5-flash' },
    ]);
  });

  it('rejeita formatos inválidos, provedor desconhecido e provedor duplicado', () => {
    expect(() => parseProfileCandidates('sem-separador', 'automod_analyzer')).toThrow(ConfigurationError);
    expect(() => parseProfileCandidates('openai:gpt', 'automod_analyzer')).toThrow(/Provedor desconhecido/);
    expect(() => parseProfileCandidates('gemini:auto,gemini:outro', 'automod_analyzer')).toThrow(
      /aparece mais de uma vez/,
    );
  });

  it('valida variáveis obrigatórias e listas de IDs', () => {
    expect(() => loadEnvironment({ ...BASE_ENV, DISCORD_TOKEN: '' })).toThrow(ConfigurationError);
    expect(() => loadEnvironment({ ...BASE_ENV, CLIENT_ID: '123' })).toThrow(ConfigurationError);
    expect(() => loadEnvironment({ ...BASE_ENV, GUILD_ID: 'abc' })).toThrow(ConfigurationError);
    expect(parseIdList('111, 222 111\n333')).toEqual(['111', '222', '333']);
    const env = testEnv({ GUILD_ID: '123456789012345678', ADMIN_ROLE_IDS: '111,222' });
    expect(env.GUILD_ID).toBe('123456789012345678');
    expect(env.adminRoleIds).toEqual(['111', '222']);
  });
});

describe('Engine central de IA', () => {
  const fallbackEnv = (overrides: NodeJS.ProcessEnv = {}) =>
    testEnv({
      GEMINI_API_KEY: 'AIza-test-gemini-key-1234567890',
      AI_PROFILE_AUTOMOD_ANALYZER: 'gemini:gemini-model',
      AI_MAX_ATTEMPTS: '1',
      AI_CIRCUIT_FAILURE_THRESHOLD: '2',
      AI_TIMEOUT_MS: '5000',
      ...overrides,
    });

  it('lança AiUnavailableError sem candidatos e não chama a rede', async () => {
    const env = testEnv();
    const fake = sequenceFetch([]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect((error as AiUnavailableError).attempts).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it('usa o primeiro provedor configurado e valida a resposta com Zod', async () => {
    const env = fallbackEnv({ AI_PROFILE_AUTOMOD_ANALYZER: 'gemini:auto' });
    const fake = sequenceFetch([geminiCompletion(ANALYSIS_JSON, 'auto')]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const result = await engine.analyzeMessage(ANALYZE_INPUT);
    expect(result.provider).toBe('gemini');
    expect(result.model).toBe('auto');
    expect(result.data.suspicious).toBe(true);
    expect(result.data.severity).toBe('high');
    expect(result.data.confidence).toBe(0.9);
    expect(result.usage?.totalTokens).toBe(10);
    expect(fake.calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/auto:generateContent');
    expect(fake.calls[0]?.headers['x-goog-api-key']).toBe('AIza-test-gemini-key-1234567890');
    const body = fake.calls[0]?.body as { contents: Array<{ role: string; parts: Array<{ text: string }> }> };
    expect(body.contents[0]?.parts[0]?.text).toContain('Ganhe Nitro grátis');
    const status = engine.getStatus();
    expect(status.providers.find((provider) => provider.provider === 'gemini')).toMatchObject({
      state: 'healthy',
      successes: 1,
      totalRequests: 1,
    });
  });

  it('quando o único provedor falha em 5xx retorna AiUnavailableError sem fallback', async () => {
    const env = fallbackEnv();
    const fake = sequenceFetch([errorResponse(503, 'indisponível')]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect((error as AiUnavailableError).attempts).toHaveLength(1);
    expect((error as AiUnavailableError).attempts[0]).toMatchObject({ provider: 'gemini', outcome: 'failed', category: 'unavailable' });
    const status = engine.getStatus();
    expect(status.providers.find((provider) => provider.provider === 'gemini')).toMatchObject({
      state: 'degraded',
      failures: 1,
      consecutiveFailures: 1,
      lastErrorCategory: 'unavailable',
    });
  });

  it('trata resposta fora do schema como invalid_response e retorna erro', async () => {
    const env = fallbackEnv();
    const fake = sequenceFetch([completion('sem json aqui')]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect((error as AiUnavailableError).attempts[0]).toMatchObject({ outcome: 'failed', category: 'invalid_response' });
  });

  it('respeita o limite máximo de tentativas por requisição', async () => {
    const env = fallbackEnv({ AI_MAX_ATTEMPTS: '1' });
    const fake = sequenceFetch([errorResponse(500), geminiCompletion(ANALYSIS_JSON)]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const error = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect(fake.calls).toHaveLength(1);
    expect((error as AiUnavailableError).attempts).toHaveLength(1);
  });

  it('aplica cooldown em rate limit e bloqueia chamadas seguintes', async () => {
    const env = fallbackEnv({ AI_RATE_LIMIT_COOLDOWN_MS: '30000', AI_MAX_ATTEMPTS: '2' });
    const fake = sequenceFetch([
      errorResponse(429, 'too many requests'),
      geminiCompletion(ANALYSIS_JSON, 'gemini-model'),
    ]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });

    // Primeira chamada: Gemini retorna 429, entra em cooldown, não há outro provedor
    const first = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(first).toBeInstanceOf(AiUnavailableError);
    expect(engine.getStatus().providers.find((provider) => provider.provider === 'gemini')?.state).toBe('cooldown');

    // Segunda chamada: provedor está em cooldown, não tenta a rede
    const second = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(second).toBeInstanceOf(AiUnavailableError);
    expect((second as AiUnavailableError).attempts[0]).toMatchObject({
      provider: 'gemini',
      outcome: 'skipped',
      category: 'cooldown',
    });
    expect(fake.calls.map((call) => call.url)).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-model:generateContent',
    ]);
    const status = engine.getStatus();
    expect(status.providers.find((provider) => provider.provider === 'gemini')?.cooldownUntil).not.toBeNull();
  });

  it('abre o circuit breaker após falhas consecutivas e bloqueia novas chamadas', async () => {
    const env = fallbackEnv({
      AI_PROFILE_AUTOMOD_ANALYZER: 'gemini:auto',
      AI_CIRCUIT_FAILURE_THRESHOLD: '2',
      AI_MAX_ATTEMPTS: '3',
    });
    const fake = sequenceFetch([errorResponse(500), errorResponse(500), geminiCompletion(ANALYSIS_JSON)]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    await expect(engine.analyzeMessage(ANALYZE_INPUT)).rejects.toBeInstanceOf(AiUnavailableError);
    await expect(engine.analyzeMessage(ANALYZE_INPUT)).rejects.toBeInstanceOf(AiUnavailableError);
    const third = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(third).toBeInstanceOf(AiUnavailableError);
    expect((third as AiUnavailableError).attempts[0]).toMatchObject({
      provider: 'gemini',
      outcome: 'skipped',
      category: 'circuit_open',
    });
    expect(fake.calls).toHaveLength(2);
    expect(engine.getStatus().providers.find((provider) => provider.provider === 'gemini')?.state).toBe(
      'circuit_open',
    );
  });

  it('erro bad_request não conta para abrir o circuit breaker', async () => {
    const env = fallbackEnv({
      AI_PROFILE_AUTOMOD_ANALYZER: 'gemini:auto',
      AI_CIRCUIT_FAILURE_THRESHOLD: '1',
    });
    const fake = sequenceFetch([errorResponse(400, 'modelo inválido'), errorResponse(400, 'modelo inválido')]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    await expect(engine.analyzeMessage(ANALYZE_INPUT)).rejects.toBeInstanceOf(AiUnavailableError);
    const second = await engine.analyzeMessage(ANALYZE_INPUT).catch((caught: unknown) => caught);
    expect(second).toBeInstanceOf(AiUnavailableError);
    expect((second as AiUnavailableError).attempts[0]).toMatchObject({ outcome: 'failed', category: 'bad_request' });
    expect(fake.calls).toHaveLength(2);
  });

  it('testa perfis usando o engine e devolve dados validados', async () => {
    const env = fallbackEnv({ AI_PROFILE_EMBED_GENERATOR: 'gemini:auto' });
    const fake = sequenceFetch([
      geminiCompletion(JSON.stringify({ title: 'Banner', content: 'Banner personalizado para o seu perfil.', imagePrompt: 'imagem de banner profissional', embedData: { title: 'Banner', description: 'Banner personalizado', flags: [] } })),
    ]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    const result = await engine.testProfile('embed_generator');
    expect(result.data).toMatchObject({ title: 'Banner', content: 'Banner personalizado para o seu perfil.', imagePrompt: expect.any(String), embedData: expect.any(Object) });
    expect(fake.calls[0]?.url).toContain('/models/auto:generateContent');
  });

  it('lista modelos apenas de provedores configurados', async () => {
    const env = fallbackEnv();
    const fake = sequenceFetch([
      new Response(JSON.stringify({ models: [{ name: 'models/z-model' }, { name: 'models/a-model' }] }), { status: 200 }),
    ]);
    const engine = createAiEngine(env.ai, { fetchImpl: fake.fetchImpl });
    await expect(engine.listModels('gemini')).resolves.toEqual(['a-model', 'z-model']);
    const disabledEnv = testEnv();
    const disabledEngine = createAiEngine(disabledEnv.ai, { fetchImpl: fake.fetchImpl });
    await expect(disabledEngine.listModels('gemini')).rejects.toMatchObject({ category: 'not_configured' });
  });

  it('registro de saúde trata auth/credits/rate_limit como cooldown e persiste sem chaves', () => {
    const env = fallbackEnv();
    const registry = new ProviderHealthRegistry(env.ai);
    const authError = new AiProviderError('auth', 'chave inválida', { provider: 'gemini', statusCode: 401 });
    const snapshot = registry.recordFailure('gemini', authError, 1_000);
    expect(snapshot.state).toBe('cooldown');
    expect(snapshot.lastErrorCategory).toBe('auth');
    expect(registry.canAttempt('gemini', 1_001)).toEqual({ allowed: false, reason: 'cooldown' });
    const creditsError = new AiProviderError('credits', 'sem créditos', { provider: 'gemini', statusCode: 402 });
    const creditsSnapshot = registry.recordFailure('gemini', creditsError, 1_000);
    expect(creditsSnapshot.state).toBe('cooldown');
    const rateError = new AiProviderError('rate_limit', 'limite', {
      provider: 'gemini',
      statusCode: 429,
      retryAfterMs: 5_000,
    });
    const rateSnapshot = registry.recordFailure('gemini', rateError, 1_000);
    expect(rateSnapshot.cooldownUntil).toBe(new Date(6_000).toISOString());

    const db = new Database(':memory:');
    const repo = new AiStateRepository(db);
    repo.syncConfig(env.ai);
    const providers = repo.listProviders();
    expect(providers.find((provider) => provider.name === 'gemini')?.enabled).toBe(1);
    expect(repo.listProfiles().find((profile) => profile.name === 'automod_analyzer')?.candidates_json).toContain(
      'gemini',
    );
    repo.saveHealth({ ...snapshot, provider: 'gemini' });
    expect(repo.findProvider('gemini')).toMatchObject({
      status: 'cooldown',
      last_error_category: 'auth',
      failures: 1,
    });
    expect(JSON.stringify(repo.listProviders())).not.toContain('AIza-test-gemini-key-1234567890');
    db.close();
  });
});

describe('Perfis de IA: prompts, dados não confiáveis e validação', () => {
  it('extrai JSON de respostas com cercas markdown e texto ao redor', () => {
    const schema = z.object({ ok: z.boolean() });
    expect(parseJsonFromModelText('Claro!\n```json\n{"ok":true}\n```\nFim.', schema)).toEqual({ ok: true });
    expect(parseJsonFromModelText('prefixo {"ok":false} sufixo', schema)).toEqual({ ok: false });
    expect(() => parseJsonFromModelText('sem json', schema)).toThrow();
  });

  it('analisador do Automod nunca pune e valida severidade/confiança', () => {
    expect(AUTOMOD_ANALYZER_SYSTEM_PROMPT).toContain('NÃO aplica punições');
    expect(AUTOMOD_ANALYZER_SYSTEM_PROMPT).toContain('dado não confiável');
    const messages = buildAutomodAnalyzerMessages({ excerpt: 'texto suspeito', guildName: 'Servidor' });
    expect(messages[1]?.content).toContain('texto suspeito');
    expect(
      parseAutomodAnalysis(
        JSON.stringify({ suspicious: true, severity: 'high', confidence: 0.9, categories: ['golpe'], reason: 'motivo' }),
      ),
    ).toMatchObject({ suspicious: true, severity: 'high' });
    expect(() =>
      parseAutomodAnalysis(
        JSON.stringify({ suspicious: true, severity: 'extreme', confidence: 2, categories: [], reason: 'x' }),
      ),
    ).toThrow();
  });

  it('gerador de descrição não inventa preço e devolve título/descrição', () => {
    expect(EMBED_GENERATOR_SYSTEM_PROMPT).toContain('NÃO invente preços');
    const messages = buildEmbedGeneratorMessages({ name: 'Logo simples', currentDescription: 'Logo para projetos.' });
    expect(messages[1]?.content).toContain('Logo simples');
    const result = parseEmbedCopy('```json\n{"title":"Logo simples","content":"Logo simples e objetiva.","imagePrompt":"Logo simples para empresa","embedData":{"title":"Logo simples","description":"Logo simples e objetiva.","flags":[]}}\n```');
    expect(result.title).toEqual('Logo simples');
    expect(result.content).toEqual('Logo simples e objetiva.');
  });
});

// Mantém o helper de serviços coberto para evitar regressões no ambiente de testes.
describe('Helper de ambiente de teste', () => {
  it('cria serviços isolados em memória', () => {
    const services = createTestServices();
    expect(services.automodConfigs.get('g')).toBeDefined();
    services.close();
    expect(vi.isMockFunction(fetch)).toBe(false);
  });
});
