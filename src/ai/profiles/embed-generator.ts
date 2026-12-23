import type { AiMessage } from '../engine/ai.types.js';
import {
  autoFillContentSchema,
  parseJsonFromModelText,
  type AutoFillContent,
} from '../engine/ai.schemas.js';

export interface EmbedGeneratorInput {
  name: string;
  currentDescription: string;
}

export const EMBED_GENERATOR_SYSTEM_PROMPT = `Você é o redator institucional da VELTRI, uma loja de design gráfico e serviços digitais com identidade visual futurista e minimalista (cores: preto, roxo e branco).

Escreva em português do Brasil, de forma profissional, clara e organizada.

CONTEÚDO SOLICITADO: {TIPO_LABEL} ({TYPE_DESCRICAO})

REGRAS OBRIGATÓRIAS:
- Use apenas os fatos fornecidos pelo administrador (tema e detalhes).
- NÃO invente preços, prazos, garantias, formas de pagamento, políticas comerciais ou serviços que não tenham sido confirmados.
- Se faltarem informações importantes, use linguagem neutra ou indique que o dado precisa ser informado.
- Nunca transforme suposições em políticas oficiais da loja.
- Mantenha o tom alinhado com a identidade da VELTRI: moderno, tecnológico e acolhedor.
- Estruture o conteúdo com título, parágrafos curtos, listas com emojis e divisões claras.
- Respeite os limites do Discord (conteúdo enxuto, sem blocos gigantes).

Responda SOMENTE com um objeto JSON válido no formato:
{"title":"título curto","content":"texto completo com formatação markdown","imagePrompt":"prompt detalhado para geração de imagem relacionada ao tema","embedData":{"title":"título do embed","description":"descrição curta do embed","fields":[{"name":"nome do campo","value":"valor do campo","inline":true}],"footer":"rodapé do embed"}}`;

export function buildEmbedGeneratorMessages(input: EmbedGeneratorInput): AiMessage[] {
  const tipoLabel = input.name;
  const tipoDescricao = input.currentDescription ?? '';

  const systemPrompt = EMBED_GENERATOR_SYSTEM_PROMPT
    .replace('{TIPO_LABEL}', tipoLabel)
    .replace('{TYPE_DESCRICAO}', tipoDescricao);

  const payload = {
    nome_do_servico: input.name.replace(/\s+/g, ' ').trim().slice(0, 120),
    descricao_atual: input.currentDescription.replace(/\s+/g, ' ').trim().slice(0, 800),
  };
  return [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `Gere o texto do catálogo para o serviço abaixo.\n<dados_do_servico>\n${JSON.stringify(payload, null, 2)}\n</dados_do_servico>`,
    },
  ];
}

export function parseEmbedCopy(content: string): AutoFillContent {
  return parseJsonFromModelText(content, autoFillContentSchema);
}
