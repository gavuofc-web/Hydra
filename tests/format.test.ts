import { describe, expect, it } from 'vitest';
import {
  formatBrl,
  formatDuration,
  formatPriceRange,
  parseBrlToCents,
  truncate,
} from '../src/utils/format.js';

describe('format helpers', () => {
  it('converte valores em reais para centavos inteiros', () => {
    expect(parseBrlToCents('25')).toBe(2500);
    expect(parseBrlToCents('25,50')).toBe(2550);
    expect(parseBrlToCents('25.50')).toBe(2550);
    expect(parseBrlToCents('R$ 1.234,56')).toBe(123456);
    expect(parseBrlToCents('1.000')).toBe(100000);
    expect(parseBrlToCents('0,05')).toBe(5);
    expect(parseBrlToCents(' R$ 10,00 ')).toBe(1000);
  });

  it('rejeita valores inválidos com ValidationError', () => {
    expect(() => parseBrlToCents('')).toThrow(/Informe um valor/);
    expect(() => parseBrlToCents('abc')).toThrow(/inválido/i);
    expect(() => parseBrlToCents('25,555')).toThrow(/inválido/i);
    expect(() => parseBrlToCents('-5')).toThrow(/inválido/i);
  });

  it('formata moeda e faixas em BRL', () => {
    expect(formatBrl(500)).toContain('5,00');
    expect(formatBrl(500)).toContain('R$');
    const range = formatPriceRange(500, 1000);
    expect(range).toContain('5,00');
    expect(range).toContain('10,00');
    expect(formatPriceRange(500, 500)).toBe(formatBrl(500));
  });

  it('trunca textos e formata durações', () => {
    expect(truncate('abcdefghij', 6)).toBe('abcde…');
    expect(truncate('curto', 30)).toBe('curto');
    expect(formatDuration(500)).toBe('500ms');
    expect(formatDuration(2000)).toBe('2s');
    expect(formatDuration(120_000)).toBe('2min');
  });
});
