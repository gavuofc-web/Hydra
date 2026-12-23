export const AI_PROVIDERS = ['gemini', 'groq', 'openrouter'] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

export const AI_PROFILES = [
  'automod_analyzer',
  'embed_generator',
] as const;
export type AiProfileName = (typeof AI_PROFILES)[number];

export type AiErrorCategory =
  | 'auth'
  | 'rate_limit'
  | 'credits'
  | 'timeout'
  | 'unavailable'
  | 'invalid_response'
  | 'bad_request'
  | 'not_configured'
  | 'unknown';

export type AiSkipReason = 'not_configured' | 'disabled' | 'cooldown' | 'circuit_open' | 'duplicate_provider';

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ProviderConfig {
  name: AiProviderName;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  /** Modelo padrão opcional do provedor; nunca é escolhido automaticamente. */
  defaultModel?: string;
}

export interface ProfileTarget {
  provider: AiProviderName;
  model: string;
}

export interface ProfileConfig {
  name: AiProfileName;
  description: string;
  candidates: ProfileTarget[];
}

export interface AiRuntimeConfig {
  providers: Record<AiProviderName, ProviderConfig>;
  profiles: Record<AiProfileName, ProfileConfig>;
  timeoutMs: number;
  maxAttempts: number;
  failureThreshold: number;
  circuitOpenMs: number;
  rateLimitCooldownMs: number;
  creditsCooldownMs: number;
  authCooldownMs: number;
}

export interface AiExecutionAttempt {
  provider: AiProviderName;
  model: string | null;
  outcome: 'success' | 'failed' | 'skipped';
  category?: AiErrorCategory | AiSkipReason;
  latencyMs?: number;
  message?: string;
}

export interface AiExecutionResult<T> {
  value: T;
  provider: AiProviderName;
  model: string;
  latencyMs: number;
  usage?: AiUsage;
  attempts: AiExecutionAttempt[];
}

export interface ProviderModel {
  id: string;
}

export interface ProviderStatusSnapshot {
  provider: AiProviderName;
  enabled: boolean;
  configured: boolean;
  baseUrl: string;
  state: 'disabled' | 'not_configured' | 'unknown' | 'healthy' | 'degraded' | 'cooldown' | 'circuit_open';
  circuitState: 'closed' | 'open' | 'half_open';
  consecutiveFailures: number;
  totalRequests: number;
  successes: number;
  failures: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastErrorCategory: AiErrorCategory | null;
  lastCheckedAt: string | null;
  cooldownUntil: string | null;
  circuitOpenedUntil: string | null;
}

export interface AiStatusSnapshot {
  providers: ProviderStatusSnapshot[];
  profiles: Array<{
    name: AiProfileName;
    description: string;
    candidates: ProfileTarget[];
    available: boolean;
  }>;
  limits: {
    timeoutMs: number;
    maxAttempts: number;
    failureThreshold: number;
    circuitOpenMs: number;
  };
}
