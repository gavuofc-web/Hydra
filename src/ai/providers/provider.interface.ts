import type { AiErrorCategory, AiMessage, AiUsage, ProviderConfig } from '../engine/ai.types.js';

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class AiProviderError extends Error {
  readonly category: AiErrorCategory;
  readonly provider: string;
  readonly statusCode: number | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(
    category: AiErrorCategory,
    message: string,
    options: { provider: string; statusCode?: number; retryAfterMs?: number; cause?: unknown },
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AiProviderError';
    this.category = category;
    this.provider = options.provider;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface ProviderChatRequest {
  model: string;
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs: number;
}

export interface ProviderChatResult {
  content: string;
  model: string;
  usage?: AiUsage;
  latencyMs: number;
}

export interface AiProvider {
  readonly name: ProviderConfig['name'];
  readonly config: ProviderConfig;
  isConfigured(): boolean;
  listModels(timeoutMs: number): Promise<string[]>;
  chat(request: ProviderChatRequest): Promise<ProviderChatResult>;
}
