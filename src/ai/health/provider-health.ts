import type {
  AiErrorCategory,
  AiProviderName,
  AiRuntimeConfig,
  ProviderStatusSnapshot,
} from '../engine/ai.types.js';
import type { AiProviderError } from '../providers/provider.interface.js';
import { CircuitBreaker } from './circuit-breaker.js';
import { truncate } from '../../utils/format.js';

interface HealthEntry {
  breaker: CircuitBreaker;
  cooldownUntil: number | null;
  totalRequests: number;
  successes: number;
  failures: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastErrorCategory: AiErrorCategory | null;
  lastCheckedAt: number | null;
}

export type AttemptPermission =
  | { allowed: true }
  | { allowed: false; reason: 'not_configured' | 'cooldown' | 'circuit_open' };

export class ProviderHealthRegistry {
  private readonly entries = new Map<AiProviderName, HealthEntry>();

  constructor(
    private readonly config: AiRuntimeConfig,
    private readonly onUpdate?: (snapshot: ProviderStatusSnapshot) => void,
  ) {
    for (const provider of Object.values(config.providers)) {
      this.entries.set(provider.name, {
        breaker: new CircuitBreaker(config.failureThreshold, config.circuitOpenMs),
        cooldownUntil: null,
        totalRequests: 0,
        successes: 0,
        failures: 0,
        lastLatencyMs: null,
        lastError: null,
        lastErrorCategory: null,
        lastCheckedAt: null,
      });
    }
  }

  canAttempt(provider: AiProviderName, now = Date.now()): AttemptPermission {
    const providerConfig = this.config.providers[provider];
    const entry = this.entries.get(provider);
    if (!providerConfig || !entry) return { allowed: false, reason: 'not_configured' };
    if (!providerConfig.enabled || providerConfig.apiKey.trim().length === 0) {
      return { allowed: false, reason: 'not_configured' };
    }
    if (entry.cooldownUntil !== null && now < entry.cooldownUntil) {
      return { allowed: false, reason: 'cooldown' };
    }
    if (!entry.breaker.canAttempt(now)) return { allowed: false, reason: 'circuit_open' };
    return { allowed: true };
  }

  recordSuccess(provider: AiProviderName, latencyMs: number, now = Date.now()): ProviderStatusSnapshot {
    const entry = this.requireEntry(provider);
    entry.breaker.onSuccess();
    entry.cooldownUntil = null;
    entry.totalRequests += 1;
    entry.successes += 1;
    entry.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    entry.lastError = null;
    entry.lastErrorCategory = null;
    entry.lastCheckedAt = now;
    const snapshot = this.snapshot(provider, now);
    this.emit(snapshot);
    return snapshot;
  }

  recordFailure(provider: AiProviderName, error: AiProviderError, now = Date.now()): ProviderStatusSnapshot {
    const entry = this.requireEntry(provider);
    entry.totalRequests += 1;
    entry.failures += 1;
    entry.lastError = truncate(error.message, 400);
    entry.lastErrorCategory = error.category;
    entry.lastCheckedAt = now;

    if (error.category === 'bad_request') {
      // Erro específico da requisição/modelo: não derruba a saúde do provedor.
      const snapshot = this.snapshot(provider, now);
      this.emit(snapshot);
      return snapshot;
    }

    entry.breaker.onFailure(now);
    const cooldown = this.cooldownFor(error.category, error.retryAfterMs);
    if (cooldown !== null) entry.cooldownUntil = now + cooldown;
    const snapshot = this.snapshot(provider, now);
    this.emit(snapshot);
    return snapshot;
  }

  private cooldownFor(category: AiErrorCategory, retryAfterMs: number | undefined): number | null {
    switch (category) {
      case 'rate_limit':
        return retryAfterMs ?? this.config.rateLimitCooldownMs;
      case 'credits':
        return Math.max(retryAfterMs ?? 0, this.config.creditsCooldownMs);
      case 'auth':
        return this.config.authCooldownMs;
      default:
        return null;
    }
  }

  snapshot(provider: AiProviderName, now = Date.now()): ProviderStatusSnapshot {
    const providerConfig = this.config.providers[provider];
    const entry = this.requireEntry(provider);
    const circuit = entry.breaker.snapshot();
    const configured = Boolean(providerConfig?.enabled && providerConfig.apiKey.trim().length > 0);
    const cooling = entry.cooldownUntil !== null && now < entry.cooldownUntil;
    const circuitOpen = circuit.state === 'open' && circuit.openedUntil !== null && now < circuit.openedUntil;

    let state: ProviderStatusSnapshot['state'];
    if (!providerConfig?.enabled) state = 'disabled';
    else if (!configured) state = 'not_configured';
    else if (cooling) state = 'cooldown';
    else if (circuitOpen) state = 'circuit_open';
    else if (entry.lastCheckedAt === null) state = 'unknown';
    else if (circuit.consecutiveFailures > 0 || circuit.state === 'half_open') state = 'degraded';
    else state = 'healthy';

    return {
      provider,
      enabled: providerConfig?.enabled ?? false,
      configured,
      baseUrl: providerConfig?.baseUrl ?? '',
      state,
      circuitState: circuit.state,
      consecutiveFailures: circuit.consecutiveFailures,
      totalRequests: entry.totalRequests,
      successes: entry.successes,
      failures: entry.failures,
      lastLatencyMs: entry.lastLatencyMs,
      lastError: entry.lastError,
      lastErrorCategory: entry.lastErrorCategory,
      lastCheckedAt: entry.lastCheckedAt === null ? null : new Date(entry.lastCheckedAt).toISOString(),
      cooldownUntil: entry.cooldownUntil === null ? null : new Date(entry.cooldownUntil).toISOString(),
      circuitOpenedUntil: circuit.openedUntil === null ? null : new Date(circuit.openedUntil).toISOString(),
    };
  }

  all(now = Date.now()): ProviderStatusSnapshot[] {
    return (Object.keys(this.config.providers) as AiProviderName[]).map((provider) => this.snapshot(provider, now));
  }

  private requireEntry(provider: AiProviderName): HealthEntry {
    const entry = this.entries.get(provider);
    if (!entry) throw new Error(`Provedor desconhecido: ${provider}`);
    return entry;
  }

  private emit(snapshot: ProviderStatusSnapshot): void {
    try {
      this.onUpdate?.(snapshot);
    } catch {
      // Persistência de saúde nunca deve interromper uma chamada de IA.
    }
  }
}
