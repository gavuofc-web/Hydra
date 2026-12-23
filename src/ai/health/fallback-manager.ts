import { AppError } from '../../utils/errors.js';
import type {
  AiExecutionAttempt,
  AiExecutionResult,
  AiMessage,
  AiProfileName,
  AiProviderName,
  AiRuntimeConfig,
} from '../engine/ai.types.js';
import { AiProviderError, type AiProvider, type ProviderChatResult } from '../providers/provider.interface.js';
import type { ProviderHealthRegistry } from './provider-health.js';

export class AiUnavailableError extends AppError {
  constructor(
    readonly profile: AiProfileName,
    readonly attempts: AiExecutionAttempt[],
  ) {
    const lastAttempt = attempts[attempts.length - 1];
    const lastErrorDetail = lastAttempt
      ? ` | última tentativa: ${lastAttempt.provider}:${lastAttempt.model ?? '—'} → ${lastAttempt.outcome}${lastAttempt.category ? ` (${lastAttempt.category})` : ''}${lastAttempt.message ? ` — ${lastAttempt.message}` : ''}`
      : '';
    super(`Nenhum provedor de IA conseguiu responder ao perfil ${profile}.${lastErrorDetail}`, {
      code: 'AI_UNAVAILABLE',
      userMessage:
        'A IA está indisponível ou ainda não foi configurada. Verifique as variáveis AI_PROFILE_* e as chaves dos provedores, ou use /ia status.',
    });
  }
}

export interface ChatExecutionOptions<T> {
  profile: AiProfileName;
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  validate: (raw: ProviderChatResult) => T;
}

function normalizeError(error: unknown, provider: AiProviderName): AiProviderError {
  if (error instanceof AiProviderError) return error;
  return new AiProviderError('unknown', error instanceof Error ? error.message : String(error), { provider });
}

/**
 * Executa no máximo uma tentativa por provedor, respeitando o limite global de
 * tentativas. Falhas de validação também acionam o próximo candidato.
 */
export class FallbackManager {
  constructor(
    private readonly config: AiRuntimeConfig,
    private readonly providers: Record<AiProviderName, AiProvider>,
    private readonly health: ProviderHealthRegistry,
  ) {}

  async executeChat<T>(options: ChatExecutionOptions<T>): Promise<AiExecutionResult<T>> {
    const profile = this.config.profiles[options.profile];
    const attempts: AiExecutionAttempt[] = [];
    const seenProviders = new Set<AiProviderName>();
    let attemptsMade = 0;

    for (const candidate of profile.candidates) {
      if (attemptsMade >= this.config.maxAttempts) break;

      if (seenProviders.has(candidate.provider)) {
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          outcome: 'skipped',
          category: 'duplicate_provider',
        });
        continue;
      }
      seenProviders.add(candidate.provider);

      const provider = this.providers[candidate.provider];
      if (!provider || !provider.isConfigured()) {
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          outcome: 'skipped',
          category: 'not_configured',
        });
        continue;
      }

      const permission = this.health.canAttempt(candidate.provider);
      if (!permission.allowed) {
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          outcome: 'skipped',
          category: permission.reason,
        });
        continue;
      }

      attemptsMade += 1;
      const startedAt = Date.now();
      try {
        const raw = await provider.chat({
          model: candidate.model,
          messages: options.messages,
          timeoutMs: this.config.timeoutMs,
          ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
          ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        });

        let value: T;
        try {
          value = options.validate(raw);
        } catch (validationError) {
          throw new AiProviderError(
            'invalid_response',
            `Resposta fora do formato esperado: ${validationError instanceof Error ? validationError.message : String(validationError)}`,
            { provider: candidate.provider },
          );
        }

        const latencyMs = raw.latencyMs || Date.now() - startedAt;
        this.health.recordSuccess(candidate.provider, latencyMs);
        attempts.push({
          provider: candidate.provider,
          model: raw.model,
          outcome: 'success',
          latencyMs,
        });

        return {
          value,
          provider: candidate.provider,
          model: raw.model,
          latencyMs,
          ...(raw.usage ? { usage: raw.usage } : {}),
          attempts,
        };
      } catch (error) {
        const normalized = normalizeError(error, candidate.provider);
        const latencyMs = Date.now() - startedAt;
        this.health.recordFailure(candidate.provider, normalized);
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          outcome: 'failed',
          category: normalized.category,
          latencyMs,
          message: normalized.message,
        });
      }
    }

    throw new AiUnavailableError(options.profile, attempts);
  }
}
