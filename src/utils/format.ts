import { ValidationError } from './errors.js';

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export function formatBrl(cents: number): string {
  return brlFormatter.format(cents / 100);
}

export function formatPriceRange(minCents: number, maxCents: number): string {
  if (minCents === maxCents) return formatBrl(minCents);
  return `${formatBrl(minCents)} – ${formatBrl(maxCents)}`;
}

/**
 * Aceita valores em reais como "25", "25,50", "25.50", "R$ 1.234,56".
 * Retorna sempre centavos inteiros para evitar erros de ponto flutuante.
 */
export function parseBrlToCents(input: string): number {
  let value = input.trim().replace(/^R\$\s*/i, '').replace(/[\s\u00a0]/g, '');
  if (!value) throw new ValidationError('Informe um valor em reais.', 'Informe um valor válido, por exemplo: 25,50.');

  if (value.includes(',')) {
    value = value.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(value)) {
    value = value.replace(/\./g, '');
  }

  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw new ValidationError('Valor monetário inválido.', 'Informe um valor válido, por exemplo: 25,50.');
  }

  const [integerPart = '0', fractionPart = ''] = value.split('.');
  const cents = Number(integerPart) * 100 + Number(fractionPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 100_000_000) {
    throw new ValidationError('Valor monetário fora do limite permitido.', 'O valor informado é grande demais.');
  }
  return cents;
}

export function truncate(text: string, maxLength: number, suffix = '…'): string {
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  if (maxLength <= suffix.length) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - suffix.length).trimEnd()}${suffix}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(date);
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
