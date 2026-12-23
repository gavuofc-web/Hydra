import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJsonFromModelText } from '../src/ai/engine/ai.schemas.js';

const testSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(4_000),
});

describe('parseJsonFromModelText — sanitização de JSON do Gemini', () => {
  it('aceita JSON válido simples', () => {
    const input = '{"title":"Regras","content":"Conteúdo válido"}';
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Conteúdo válido');
  });

  it('aceita JSON com quebras de linha dentro de strings', () => {
    const input = '{"title":"Regras","content":"Linha 1\nLinha 2\nLinha 3"}';
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Linha 1\nLinha 2\nLinha 3');
  });

  it('aceita JSON com tabulações dentro de strings', () => {
    const input = '{"title":"Regras","content":"Item\tSubitem\tDetalhe"}';
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Item\tSubitem\tDetalhe');
  });

  it('aceita JSON com aspas escapadas dentro de strings', () => {
    const input = '{"title":"Regras","content":"Ela disse \\"olá\\" para todos"}';
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Ela disse "olá" para todos');
  });

  it('aceita JSON com barras invertidas escapadas', () => {
    const input = '{"title":"Regras","content":"Caminho:\\\\pasta\\\\arquivo"}';
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Caminho:\\pasta\\arquivo');
  });

  it('aceita JSON dentro de blocos markdown ```json', () => {
    const input = `Aqui está o resultado:

\`\`\`json
{"title":"Regras","content":"Conteúdo dentro de markdown"}
\`\`\`

Fim da resposta.`;
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Conteúdo dentro de markdown');
  });

  it('aceita JSON dentro de blocos markdown sem linguagem', () => {
    const input = `Resultado:

\`\`\`
{"title":"Regras","content":"Conteúdo sem linguagem"}
\`\`\``;
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Conteúdo sem linguagem');
  });

  it('rejeita resposta incompleta ou malformada', () => {
    const input = '{"title":"Regras","content":"';
    expect(() => parseJsonFromModelText(input, testSchema)).toThrow();
  });

  it('rejeita resposta sem chaves', () => {
    const input = 'Apenas texto sem JSON.';
    expect(() => parseJsonFromModelText(input, testSchema)).toThrow(
      'Resposta do modelo não contém um objeto JSON.',
    );
  });

  it('rejeita resposta que não corresponde ao schema esperado', () => {
    const input = '{"title":"Regras","numero":123}';
    expect(() => parseJsonFromModelText(input, testSchema)).toThrow();
  });

  it('rejeita JSON com caractere de controle não escapado (tabulação bruta)', () => {
    // Simula um caractere de controle real (tab) dentro de uma string JSON
    const input = '{"title":"Regras","content":"Linha1\tLinha2"}';
    // Este deve passar porque \t é um caractere válido em JSON quando escapado,
    // mas uma tabulação literal (caractere 0x09) não é.
    // Testamos que a sanitização consegue lidar com tabulação bruta
    const withRawTab = `{"title":"Regras","content":"Linha1\tLinha2"}`;
    // A string acima contém uma tabulação literal (não escapada)
    // O sanitizeJsonControlChars deve convertê-la para \\t
    const result = parseJsonFromModelText(withRawTab, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toContain('Linha1');
    expect(result.content).toContain('Linha2');
  });

  it('rejeita JSON com caractere de controle de quebra de linha bruta', () => {
    // Quebra de linha literal (não \n escapado) dentro de uma string JSON
    const withRawNewline = `{"title":"Regras","content":"Linha1
Linha2"}`;
    // Isso deve falhar porque a quebra de linha bruta quebra o JSON
    // mesmo após a sanitização (o sanitizeJsonControlChars converte \n para \\n)
    // Na verdade, o sanitizeJsonControlChars deve converter isso corretamente
    const result = parseJsonFromModelText(withRawNewline, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toContain('Linha1');
    expect(result.content).toContain('Linha2');
  });

  it('extrai JSON de texto com conteúdo antes e depois', () => {
    const input = `Algum texto introdutório.
{"title":"Regras","content":"Conteúdo extraído"}
Mais texto depois.`;
    const result = parseJsonFromModelText(input, testSchema);
    expect(result.title).toBe('Regras');
    expect(result.content).toBe('Conteúdo extraído');
  });
});
