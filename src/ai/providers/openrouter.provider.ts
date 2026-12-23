import { OpenAiCompatibleProvider } from './openai-compatible.provider.js';
import type { ProviderConfig } from '../engine/ai.types.js';
import {
  AiProviderError,
  type AiProvider,
  type FetchLike,
  type ProviderChatRequest,
  type ProviderChatResult,
} from './provider.interface.js';

/**
 * Adapter do OpenRouter (API compatível com OpenAI).
 *
 * Documentação oficial: https://openrouter.ai/docs
 * Base URL padrão: https://openrouter.ai/api/v1
 * Rotas usadas: POST /chat/completions, GET /models
 * Autenticação: Authorization: Bearer <OPENROUTER_API_KEY>
 *
 * Modelos gratuitos usam sufixo :free, por exemplo:
 * - meta-llama/llama-3.1-8b-instruct:free
 * - google/gemma-2-9b-it:free
 * - microsoft/wizardlm-2-8x22b:free
 *
 * IMPORTANTE: Este provedor só permite modelos gratuitos (com sufixo :free).
 * Qualquer tentativa de usar um modelo pago será rejeitada para manter
 * o custo em R$ 0.
 */
export class OpenRouterProvider extends OpenAiCompatibleProvider {
  readonly name = 'openrouter' as const;

  constructor(config: ProviderConfig, fetchImpl?: typeof fetch) {
    super(config, fetchImpl);
  }

  private validateModelIsFree(model: string): void {
    if (!model.endsWith(':free')) {
      throw new AiProviderError(
        'bad_request',
        `Modelo pago não permitido no OpenRouter. Use apenas modelos com sufixo :free. Modelo informado: ${model}`,
        { provider: this.name },
      );
    }
  }

  override async chat(request: ProviderChatRequest): Promise<ProviderChatResult> {
    // Validar que o modelo é gratuito antes de fazer a requisição
    this.validateModelIsFree(request.model);
    return super.chat(request);
  }
}
