import { OpenAiCompatibleProvider } from './openai-compatible.provider.js';
import type { ProviderConfig } from '../engine/ai.types.js';

/**
 * Adapter do Groq (API compatível com OpenAI).
 *
 * Documentação oficial: https://console.groq.com/docs
 * Base URL padrão: https://api.groq.com/openai/v1
 * Rotas usadas: POST /chat/completions, GET /models
 * Autenticação: Authorization: Bearer <GROQ_API_KEY>
 *
 * Modelos gratuitos recomendados:
 * - llama-3.1-8b-instant
 * - llama-3.3-70b-versatile
 * - mixtral-8x7b-32768
 */
export class GroqProvider extends OpenAiCompatibleProvider {
  readonly name = 'groq' as const;

  constructor(config: ProviderConfig, fetchImpl?: typeof fetch) {
    super(config, fetchImpl);
  }
}
