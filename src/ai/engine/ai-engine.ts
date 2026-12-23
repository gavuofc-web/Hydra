import type { AiProfileName, AiProviderName, AiRuntimeConfig, AiStatusSnapshot, ProviderConfig, ProfileConfig } from './ai.types.js';
import type { AiExecutionResult } from './ai.types.js';
import { AiRouter } from './ai-router.js';
import {
  buildAutomodAnalyzerMessages,
  parseAutomodAnalysis,
  type AutomodAnalyzerInput,
} from '../profiles/automod-analyzer.js';
import {
  buildEmbedGeneratorMessages,
  parseEmbedCopy,
  type EmbedGeneratorInput,
} from '../profiles/embed-generator.js';
import type { AiErrorCategory, AiMessage, AiUsage } from './ai.types.js';
import type {
  AutomodAnalysis,
  AutoFillContent,
} from './ai.schemas.js';
import {
  parseJsonFromModelText,
  autoFillContentSchema,
} from './ai.schemas.js';
import { FallbackManager } from '../health/fallback-manager.js';
import { ProviderHealthRegistry } from '../health/provider-health.js';
import { GeminiProvider } from '../providers/gemini.provider.js';
import { GroqProvider } from '../providers/groq.provider.js';
import { OpenRouterProvider } from '../providers/openrouter.provider.js';
import type { AiProvider, FetchLike } from '../providers/provider.interface.js';
import { AiProviderError } from '../providers/provider.interface.js';
import { logger } from '../../utils/logger.js';

const log = logger.child('ai-engine');

export interface AiResult<T> {
  data: T;
  provider: AiProviderName;
  model: string;
  latencyMs: number;
  usage?: AiUsage;
  attempts: AiExecutionResult<T>['attempts'];
}

function toAiResult<T>(execution: AiExecutionResult<T>): AiResult<T> {
  return {
    data: execution.value,
    provider: execution.provider,
    model: execution.model,
    latencyMs: execution.latencyMs,
    ...(execution.usage ? { usage: execution.usage } : {}),
    attempts: execution.attempts,
  };
}

export interface AiEngineOptions {
  fetchImpl?: FetchLike;
  onHealthUpdate?: (snapshot: ReturnType<ProviderHealthRegistry['snapshot']>) => void;
}

export class AiEngine {
  constructor(
    private readonly config: AiRuntimeConfig,
    private readonly router: AiRouter,
    private readonly health: ProviderHealthRegistry,
    private readonly providers: Record<AiProviderName, AiProvider>,
  ) {}

  getStatus(now = Date.now()): AiStatusSnapshot {
    return this.router.status(now);
  }

  getRuntimeConfig(): AiRuntimeConfig {
    return this.config;
  }

  getProviderConfigs(): Record<AiProviderName, ProviderConfig> {
    return this.config.providers;
  }

  getProfileConfigs(): Record<AiProfileName, ProfileConfig> {
    return this.config.profiles;
  }

  async listModels(provider: AiProviderName, timeoutMs?: number): Promise<string[]> {
    const instance = this.providers[provider];
    if (!instance.isConfigured()) {
      throw new AiProviderError('not_configured', `O provedor ${provider} não está configurado.`, { provider });
    }
    return instance.listModels(timeoutMs ?? this.config.timeoutMs);
  }

  async analyzeMessage(input: AutomodAnalyzerInput): Promise<AiResult<AutomodAnalysis>> {
    const execution = await this.router.chat('automod_analyzer', {
      messages: buildAutomodAnalyzerMessages(input),
      maxTokens: 350,
      temperature: 0.1,
      validate: (raw) => parseAutomodAnalysis(raw.content),
    });
    return toAiResult(execution);
  }

  async generateEmbedCopy(input: EmbedGeneratorInput): Promise<AiResult<AutoFillContent>> {
    const execution = await this.router.chat('embed_generator', {
      messages: buildEmbedGeneratorMessages(input),
      maxTokens: 450,
      temperature: 0.5,
      validate: (raw) => parseEmbedCopy(raw.content),
    });
    return toAiResult(execution);
  }

  /**
   * Gera conteúdo estruturado usando um perfil de IA existente (preferencialmente
   * `embed_generator`) com mensagens e validação customizadas.
   * Reutiliza o router, fallback, circuit breaker e health tracking da engine.
   *
   * Quando a resposta do modelo não é um JSON válido (ex.: caracteres de controle
   * não escapados), tenta regenerar até o limite de tentativas antes de desistir.
   */
  async generateContent(
    profile: AiProfileName,
    messages: AiMessage[],
    options: { maxTokens?: number; temperature?: number } = {},
  ): Promise<AiResult<AutoFillContent>> {
    const maxRetries = 2;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const execution = await this.router.chat(profile, {
          messages,
          maxTokens: options.maxTokens ?? 1_200,
          temperature: options.temperature ?? 0.5,
          validate: (raw) => parseJsonFromModelText(raw.content, autoFillContentSchema),
        });
        return toAiResult(execution);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // Se não é erro de JSON inválido, não tenta novamente
        if (!(error instanceof AiProviderError) || error.category !== 'invalid_response') {
          throw error;
        }

        // Se esgotou as tentativas, lança o erro acumulado
        if (attempt === maxRetries) {
          break;
        }

        log.warn('Resposta do modelo não é JSON válido; tentando regenerar.', {
          profile,
          attempt: attempt + 1,
          maxRetries,
          error: error.message,
        });
      }
    }

    throw lastError ?? new Error('Falha ao gerar conteúdo após tentativas de regeneração.');
  }

  /**
   * Executa uma chamada real e mínima para o perfil escolhido, útil para /ia testar.
   */
  async testProfile(profile: AiProfileName): Promise<AiResult<unknown>> {
    switch (profile) {
      case 'automod_analyzer':
        return this.analyzeMessage({
          guildName: 'Servidor de teste',
          excerpt: 'Ganhe Nitro grátis clicando neste link suspeito e faça login para resgatar.',
          context: 'Mensagem enviada por conta recém-criada.',
        });
      case 'embed_generator':
        return this.generateEmbedCopy({
          name: 'Banner para Discord',
          currentDescription: 'Banner personalizado para o seu perfil ou servidor.',
        });
    }
  }
}

export function createAiEngine(config: AiRuntimeConfig, options: AiEngineOptions = {}): AiEngine {
  const fetchImpl = options.fetchImpl ?? fetch;
  const providers: Record<AiProviderName, AiProvider> = {
    gemini: new GeminiProvider(config.providers.gemini, fetchImpl),
    groq: new GroqProvider(config.providers.groq, fetchImpl),
    openrouter: new OpenRouterProvider(config.providers.openrouter, fetchImpl),
  };
  const health = new ProviderHealthRegistry(config, options.onHealthUpdate);
  const fallback = new FallbackManager(config, providers, health);
  const router = new AiRouter(config, fallback, health);
  return new AiEngine(config, router, health, providers);
}
