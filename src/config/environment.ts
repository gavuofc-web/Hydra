import { z } from 'zod';
import {
  AI_PROFILES,
  AI_PROVIDERS,
  type AiProfileName,
  type AiProviderName,
  type AiRuntimeConfig,
  type ProfileConfig,
  type ProfileTarget,
  type ProviderConfig,
} from '../ai/engine/ai.types.js';
import { ConfigurationError } from '../utils/errors.js';

const snowflake = z.string().regex(/^\d{17,20}$/, 'deve ser um ID numérico do Discord');

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const optionalSnowflake = z.preprocess(emptyToUndefined, snowflake.optional());
const positiveInt = (fallback: number, min: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(min).max(max).default(fallback),
  );

const rawEnvironmentSchema = z.object({
  DISCORD_TOKEN: z.string().min(10, 'DISCORD_TOKEN está ausente ou inválido'),
  CLIENT_ID: snowflake,
  GUILD_ID: optionalSnowflake,
  DATABASE_PATH: z.string().min(1).default('./data/veltri.sqlite'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  ADMIN_ROLE_IDS: z.string().default(''),
  STAFF_ROLE_IDS: z.string().default(''),
  OWNER_ID: optionalSnowflake,
  GEMINI_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta'),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString,
  GEMINI_IMAGE_MODEL: optionalString,
  GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  GROQ_API_KEY: optionalString,
  GROQ_MODEL: optionalString,
  HUGGINGFACE_API_KEY: optionalString,
  OPENROUTER_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  OPENROUTER_API_KEY: optionalString,
  OPENROUTER_MODEL: optionalString,
  AI_PROVIDER_ORDER: z.string().default('gemini,groq,openrouter'),
  AI_ALLOW_PAID_MODELS: z.preprocess(emptyToUndefined, z.coerce.boolean().default(false)),
  // Configurações de geração de imagem
  IMAGE_PROVIDER_ORDER: z.string().default('gemini,openrouter,huggingface'),
  IMAGE_GEMINI_MODEL: optionalString,
  IMAGE_GROQ_MODEL: optionalString,
  IMAGE_OPENROUTER_MODEL: optionalString,
  IMAGE_HUGGINGFACE_MODEL: optionalString,
  IMAGE_ALLOW_PAID_MODELS: z.preprocess(emptyToUndefined, z.coerce.boolean().default(false)),
  IMAGE_MAX_ATTEMPTS_PER_PROVIDER: positiveInt(1, 1, 3),
  IMAGE_PROVIDER_TIMEOUT_MS: positiveInt(10_000, 1_000, 120_000),
  IMAGE_COOLDOWN_MS: positiveInt(30_000, 1_000, 3_600_000),
  AI_TIMEOUT_MS: positiveInt(20_000, 1_000, 120_000),
  AI_MAX_ATTEMPTS: positiveInt(3, 1, 6),
  AI_CIRCUIT_FAILURE_THRESHOLD: positiveInt(3, 1, 20),
  AI_CIRCUIT_OPEN_MS: positiveInt(60_000, 1_000, 3_600_000),
  AI_RATE_LIMIT_COOLDOWN_MS: positiveInt(30_000, 1_000, 3_600_000),
  AI_CREDITS_COOLDOWN_MS: positiveInt(300_000, 1_000, 86_400_000),
  AI_AUTH_COOLDOWN_MS: positiveInt(300_000, 1_000, 86_400_000),
  AI_PROFILE_AUTOMOD_ANALYZER: z.string().default(''),
  AI_PROFILE_EMBED_GENERATOR: z.string().default(''),
});

export interface Environment {
  DISCORD_TOKEN: string;
  CLIENT_ID: string;
  GUILD_ID: string | undefined;
  DATABASE_PATH: string;
  LOG_LEVEL: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  ADMIN_ROLE_IDS: string;
  STAFF_ROLE_IDS: string;
  OWNER_ID?: string | undefined;
  ownerId: string | undefined;
  GEMINI_BASE_URL: string;
  GEMINI_API_KEY: string | undefined;
  GEMINI_MODEL: string | undefined;
  GEMINI_IMAGE_MODEL: string | undefined;
  GROQ_BASE_URL: string;
  GROQ_API_KEY: string | undefined;
  GROQ_MODEL: string | undefined;
  OPENROUTER_BASE_URL: string;
  OPENROUTER_API_KEY: string | undefined;
  OPENROUTER_MODEL: string | undefined;
  HUGGINGFACE_API_KEY: string | undefined;
  AI_PROVIDER_ORDER: string;
  AI_ALLOW_PAID_MODELS: boolean;
  IMAGE_PROVIDER_ORDER: string;
  IMAGE_GEMINI_MODEL: string | undefined;
  IMAGE_GROQ_MODEL: string | undefined;
  IMAGE_OPENROUTER_MODEL: string | undefined;
  IMAGE_HUGGINGFACE_MODEL: string | undefined;
  IMAGE_ALLOW_PAID_MODELS: boolean;
  IMAGE_MAX_ATTEMPTS_PER_PROVIDER: number;
  IMAGE_PROVIDER_TIMEOUT_MS: number;
  IMAGE_COOLDOWN_MS: number;
  AI_TIMEOUT_MS: number;
  AI_MAX_ATTEMPTS: number;
  AI_CIRCUIT_FAILURE_THRESHOLD: number;
  AI_CIRCUIT_OPEN_MS: number;
  AI_RATE_LIMIT_COOLDOWN_MS: number;
  AI_CREDITS_COOLDOWN_MS: number;
  AI_AUTH_COOLDOWN_MS: number;
  AI_PROFILE_AUTOMOD_ANALYZER: string;
  AI_PROFILE_EMBED_GENERATOR: string;
  adminRoleIds: string[];
  staffRoleIds: string[];
  ai: AiRuntimeConfig;
}

const PROFILE_ENV_KEYS: Record<AiProfileName, keyof z.infer<typeof rawEnvironmentSchema>> = {
  automod_analyzer: 'AI_PROFILE_AUTOMOD_ANALYZER',
  embed_generator: 'AI_PROFILE_EMBED_GENERATOR',
};

export function parseIdList(value: string): string[] {
  return [...new Set(value.split(/[,\s]+/).map((item) => item.trim()).filter(Boolean))];
}

/**
 * Formato: "provedor:modelo,provedor2:modelo2". A ordem define a prioridade.
 * Não há provedor ou modelo padrão: sem essa variável o perfil fica sem candidatos.
 */
export function parseProfileCandidates(raw: string, profile: AiProfileName): ProfileTarget[] {
  const targets: ProfileTarget[] = [];
  const seen = new Set<AiProviderName>();
  for (const part of raw.split(',').map((item) => item.trim()).filter(Boolean)) {
    const separator = part.indexOf(':');
    if (separator <= 0 || separator === part.length - 1) {
      throw new ConfigurationError(
        `Formato inválido em ${PROFILE_ENV_KEYS[profile]}: "${part}". Use provedor:modelo separado por vírgulas.`,
      );
    }
    const provider = part.slice(0, separator).trim() as AiProviderName;
    const model = part.slice(separator + 1).trim();
    if (!AI_PROVIDERS.includes(provider)) {
      throw new ConfigurationError(
        `Provedor desconhecido em ${PROFILE_ENV_KEYS[profile]}: "${provider}". Use: ${AI_PROVIDERS.join(', ')}.`,
      );
    }
    if (!model) {
      throw new ConfigurationError(`Modelo vazio em ${PROFILE_ENV_KEYS[profile]} para o provedor "${provider}".`);
    }
    if (seen.has(provider)) {
      throw new ConfigurationError(
        `O provedor "${provider}" aparece mais de uma vez em ${PROFILE_ENV_KEYS[profile]}. Cada provedor pode ser tentado apenas uma vez por requisição.`,
      );
    }
    seen.add(provider);
    targets.push({ provider, model });
  }
  return targets;
}

export function loadEnvironment(source: NodeJS.ProcessEnv = process.env): Environment {
  const parsed = rawEnvironmentSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`).join('; ');
    throw new ConfigurationError(`Variáveis de ambiente inválidas: ${details}`);
  }
  const data = parsed.data;

  const providers: Record<AiProviderName, ProviderConfig> = {
    gemini: {
      name: 'gemini',
      baseUrl: data.GEMINI_BASE_URL.replace(/\/+$/, ''),
      apiKey: data.GEMINI_API_KEY?.trim() ?? '',
      enabled: Boolean(data.GEMINI_API_KEY?.trim()),
      ...(data.GEMINI_MODEL?.trim() ? { defaultModel: data.GEMINI_MODEL.trim() } : {}),
    },
    groq: {
      name: 'groq',
      baseUrl: data.GROQ_BASE_URL.replace(/\/+$/, ''),
      apiKey: data.GROQ_API_KEY?.trim() ?? '',
      enabled: Boolean(data.GROQ_API_KEY?.trim()),
      ...(data.GROQ_MODEL?.trim() ? { defaultModel: data.GROQ_MODEL.trim() } : {}),
    },
    openrouter: {
      name: 'openrouter',
      baseUrl: data.OPENROUTER_BASE_URL.replace(/\/+$/, ''),
      apiKey: data.OPENROUTER_API_KEY?.trim() ?? '',
      enabled: Boolean(data.OPENROUTER_API_KEY?.trim()),
      ...(data.OPENROUTER_MODEL?.trim() ? { defaultModel: data.OPENROUTER_MODEL.trim() } : {}),
    },
  };

  const profileDescriptions: Record<AiProfileName, string> = {
    automod_analyzer: 'Sinaliza mensagens suspeitas para revisão humana, sem aplicar punições.',
    embed_generator: 'Gera título e descrição de catálogo dentro dos dados fornecidos.',
  };

  const profiles = {} as Record<AiProfileName, ProfileConfig>;
  for (const profile of AI_PROFILES) {
    profiles[profile] = {
      name: profile,
      description: profileDescriptions[profile],
      candidates: parseProfileCandidates(String(data[PROFILE_ENV_KEYS[profile]] ?? ''), profile),
    };
  }

  const ai: AiRuntimeConfig = {
    providers,
    profiles,
    timeoutMs: data.AI_TIMEOUT_MS,
    maxAttempts: data.AI_MAX_ATTEMPTS,
    failureThreshold: data.AI_CIRCUIT_FAILURE_THRESHOLD,
    circuitOpenMs: data.AI_CIRCUIT_OPEN_MS,
    rateLimitCooldownMs: data.AI_RATE_LIMIT_COOLDOWN_MS,
    creditsCooldownMs: data.AI_CREDITS_COOLDOWN_MS,
    authCooldownMs: data.AI_AUTH_COOLDOWN_MS,
  };

  return {
    ...data,
    GUILD_ID: data.GUILD_ID,
    GEMINI_API_KEY: providers.gemini.apiKey || undefined,
    GEMINI_MODEL: data.GEMINI_MODEL?.trim() || undefined,
    GEMINI_IMAGE_MODEL: data.GEMINI_IMAGE_MODEL?.trim() || undefined,
    GROQ_API_KEY: providers.groq.apiKey || undefined,
    GROQ_MODEL: data.GROQ_MODEL?.trim() || undefined,
    HUGGINGFACE_API_KEY: data.HUGGINGFACE_API_KEY || undefined,
    OPENROUTER_API_KEY: providers.openrouter.apiKey || undefined,
    OPENROUTER_MODEL: data.OPENROUTER_MODEL?.trim() || undefined,
    AI_PROVIDER_ORDER: data.AI_PROVIDER_ORDER,
    AI_ALLOW_PAID_MODELS: data.AI_ALLOW_PAID_MODELS,
    IMAGE_PROVIDER_ORDER: data.IMAGE_PROVIDER_ORDER,
    IMAGE_GEMINI_MODEL: data.IMAGE_GEMINI_MODEL?.trim() || undefined,
    IMAGE_GROQ_MODEL: data.IMAGE_GROQ_MODEL?.trim() || undefined,
    IMAGE_OPENROUTER_MODEL: data.IMAGE_OPENROUTER_MODEL?.trim() || undefined,
    IMAGE_HUGGINGFACE_MODEL: data.IMAGE_HUGGINGFACE_MODEL?.trim() || undefined,
    IMAGE_ALLOW_PAID_MODELS: data.IMAGE_ALLOW_PAID_MODELS,
    IMAGE_MAX_ATTEMPTS_PER_PROVIDER: data.IMAGE_MAX_ATTEMPTS_PER_PROVIDER,
    IMAGE_PROVIDER_TIMEOUT_MS: data.IMAGE_PROVIDER_TIMEOUT_MS,
    IMAGE_COOLDOWN_MS: data.IMAGE_COOLDOWN_MS,
    adminRoleIds: parseIdList(data.ADMIN_ROLE_IDS),
    staffRoleIds: parseIdList(data.STAFF_ROLE_IDS),
    ownerId: data.OWNER_ID?.trim() || undefined,
    ai,
  };
}

/** Nunca inclui chaves; seguro para logs e diagnóstico. */
export function describeEnvironment(env: Environment): Record<string, unknown> {
  return {
    clientId: env.CLIENT_ID,
    guildId: env.GUILD_ID ?? 'global',
    databasePath: env.DATABASE_PATH,
    logLevel: env.LOG_LEVEL,
    providers: Object.fromEntries(
      Object.values(env.ai.providers).map((provider) => [
        provider.name,
        {
          enabled: provider.enabled,
          baseUrl: provider.baseUrl,
          ...(provider.defaultModel ? { defaultModel: provider.defaultModel } : {}),
        },
      ]),
    ),
    profiles: Object.fromEntries(
      Object.values(env.ai.profiles).map((profile) => [profile.name, profile.candidates]),
    ),
  };
}
