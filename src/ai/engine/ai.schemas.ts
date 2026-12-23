import { z } from 'zod';

const textPartSchema = z.object({ text: z.string() });
const messageContentSchema = z.union([z.string(), z.array(textPartSchema), z.null()]);

const usageSchema = z.object({
  prompt_tokens: z.number().nonnegative().optional(),
  completion_tokens: z.number().nonnegative().optional(),
  total_tokens: z.number().nonnegative().optional(),
});

export const chatCompletionResponseSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: messageContentSchema.optional(),
        }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: usageSchema.optional(),
});

export type ChatCompletionResponse = z.infer<typeof chatCompletionResponseSchema>;

export const modelsResponseSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1) })),
});

export const geminiPartSchema = z.object({
  text: z.string().optional(),
  thought: z.boolean().optional(),
});

export const geminiGenerateContentResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            role: z.string().optional(),
            parts: z.array(geminiPartSchema),
          })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z
    .object({
      blockReason: z.string().optional(),
    })
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().nonnegative().optional(),
      candidatesTokenCount: z.number().nonnegative().optional(),
      totalTokenCount: z.number().nonnegative().optional(),
    })
    .optional(),
  modelVersion: z.string().optional(),
});

export type GeminiGenerateContentResponse = z.infer<typeof geminiGenerateContentResponseSchema>;

export const geminiModelsResponseSchema = z.object({
  models: z.array(
    z.object({
      name: z.string().min(1),
      supportedGenerationMethods: z.array(z.string()).optional(),
    }),
  ),
});

export const orderSummarySchema = z.object({
  summary: z.string().trim().min(1).max(1_200),
  requirements: z.array(z.string().trim().min(1).max(240)).max(12),
  flags: z.array(z.string().trim().min(1).max(160)).max(8),
});

export type OrderSummary = z.infer<typeof orderSummarySchema>;

export const automodAnalysisSchema = z.object({
  suspicious: z.boolean(),
  severity: z.enum(['low', 'medium', 'high']),
  confidence: z.number().min(0).max(1),
  categories: z.array(z.string().trim().min(1).max(60)).max(8),
  reason: z.string().trim().min(1).max(600),
});

export type AutomodAnalysis = z.infer<typeof automodAnalysisSchema>;

export const embedCopySchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(800),
});

export type EmbedCopy = z.infer<typeof embedCopySchema>;

export const autoFillContentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(4_000),
  imagePrompt: z.string().trim().min(1).max(1_000).optional(),
  embedData: z
    .object({
      title: z.string().trim().min(1).max(256).optional(),
      description: z.string().trim().min(1).max(4_000).optional(),
      fields: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(256),
            value: z.string().trim().min(1).max(1_024),
            inline: z.boolean().optional(),
          }),
        )
        .max(25)
        .optional(),
      imageUrl: z.string().url().optional().nullable(),
      thumbnailUrl: z.string().url().optional().nullable(),
      color: z.string().optional().nullable(),
      footer: z.string().trim().min(1).max(2048).optional(),
    })
    .optional(),
});

export type AutoFillContent = z.infer<typeof autoFillContentSchema>;

export const SALES_REPLY_MAX_LENGTH = 1_600;

export const geminiImageGenerateRequestSchema = z.object({
  instances: z.array(
    z.object({
      prompt: z.string().min(1),
    }),
  ),
  parameters: z
    .object({
      sampleCount: z.number().int().min(1).max(4).optional(),
      aspectRatio: z
        .enum(['1:1', '3:4', '4:3', '9:16', '16:9'])
        .optional(),
    })
    .optional(),
});

export type GeminiImageGenerateRequest = z.infer<
  typeof geminiImageGenerateRequestSchema
>;

export const geminiImageGenerateResponseSchema = z.object({
  predictions: z.array(
    z.object({
      bytesBase64Encoded: z.string().min(1),
    }),
  ),
});

export type GeminiImageGenerateResponse = z.infer<
  typeof geminiImageGenerateResponseSchema
>;

/**
 * Sanitiza caracteres de controle dentro de strings JSON.
 *
 * O JSON RFC 8259 proíbe caracteres de controle (U+0000 a U+001F) não escapados
 * dentro de strings. Modelos de IA podem retornar quebras de linha brutas,
 * tabulações ou outros caracteres de controle dentro de valores de string,
 * o que torna o JSON inválido para JSON.parse().
 *
 * Esta função percorre a string caractere por caractere, detectando quando
 * está dentro de uma string JSON (entre aspas duplas) e escapando caracteres
 * de controle encontrados. Caracteres fora de strings são preservados.
 *
 * Não remove nem altera dados válidos: apenas escapa o que é necessário
 * para tornar o JSON sintaticamente correto.
 */
function sanitizeJsonControlChars(text: string): string {
  const result: string[] = [];
  let inString = false;
  let escapeNext = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);

    if (escapeNext) {
      result.push(ch);
      escapeNext = false;
      continue;
    }

    if (ch === '\\') {
      result.push(ch);
      escapeNext = true;
      continue;
    }

    if (ch === '"') {
      inString = !inString;
      result.push(ch);
      continue;
    }

    if (inString) {
      const code = ch.charCodeAt(0);
      // Caracteres de controle: U+0000 a U+001F
      if (code < 0x20) {
        switch (code) {
          case 0x08: result.push('\\b'); break;  // backspace
          case 0x09: result.push('\\t'); break;  // tab
          case 0x0a: result.push('\\n'); break;  // line feed
          case 0x0c: result.push('\\f'); break;  // form feed
          case 0x0d: result.push('\\r'); break;  // carriage return
          default:
            // Outros caracteres de controle: escapam como \u00XX
            result.push(`\\u${code.toString(16).padStart(4, '0')}`);
            break;
        }
        continue;
      }
    }

    result.push(ch);
  }

  return result.join('');
}

/**
 * Extrai JSON de uma resposta de modelo, aceitando cercas markdown e texto ao redor.
 * Sanitiza caracteres de controle dentro de strings para evitar falhas de parse.
 * Lança erro quando não há JSON sintaticamente válido.
 */
export function parseJsonFromModelText<T>(text: string, schema: z.ZodType<T>): T {
  let cleaned = text.trim();

  // Extrai conteúdo de blocos markdown ```json ... ``` ou ``` ... ```
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    cleaned = fenced[1].trim();
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Resposta do modelo não contém um objeto JSON.');
  }

  const jsonText = cleaned.slice(firstBrace, lastBrace + 1);

  // Sanitiza caracteres de controle dentro de strings antes de fazer o parse
  const sanitized = sanitizeJsonControlChars(jsonText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(sanitized);
  } catch (error) {
    const jsonError = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Resposta do modelo contém JSON inválido: ${jsonError}`,
    );
  }

  return schema.parse(parsed);
}
