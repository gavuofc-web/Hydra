import type {
  AiExecutionResult,
  AiMessage,
  AiProfileName,
  AiRuntimeConfig,
  AiStatusSnapshot,
  ProfileTarget,
} from './ai.types.js';
import type { ProviderChatResult } from '../providers/provider.interface.js';
import type { ProviderHealthRegistry } from '../health/provider-health.js';
import type { FallbackManager } from '../health/fallback-manager.js';

export interface RouterChatOptions<T> {
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  validate: (raw: ProviderChatResult) => T;
}

/**
 * Resolve o perfil para sua cadeia ordenada de provedores/modelos e delega ao
 * FallbackManager. A ordem em AI_PROFILE_* é a prioridade.
 */
export class AiRouter {
  constructor(
    private readonly config: AiRuntimeConfig,
    private readonly fallback: FallbackManager,
    private readonly health: ProviderHealthRegistry,
  ) {}

  async chat<T>(profile: AiProfileName, options: RouterChatOptions<T>): Promise<AiExecutionResult<T>> {
    return this.fallback.executeChat({
      profile,
      messages: options.messages,
      validate: options.validate,
      ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    });
  }

  candidatesFor(profile: AiProfileName): ProfileTarget[] {
    return this.config.profiles[profile].candidates;
  }

  status(now = Date.now()): AiStatusSnapshot {
    const providers = this.health.all(now);
    return {
      providers,
      profiles: (Object.keys(this.config.profiles) as AiProfileName[]).map((name) => {
        const profile = this.config.profiles[name];
        return {
          name,
          description: profile.description,
          candidates: profile.candidates,
          available: profile.candidates.some((target) => {
            const provider = this.config.providers[target.provider];
            return Boolean(provider?.enabled && provider.apiKey.trim().length > 0);
          }),
        };
      }),
      limits: {
        timeoutMs: this.config.timeoutMs,
        maxAttempts: this.config.maxAttempts,
        failureThreshold: this.config.failureThreshold,
        circuitOpenMs: this.config.circuitOpenMs,
      },
    };
  }
}
