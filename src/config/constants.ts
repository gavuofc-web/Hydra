import { MessageFlags } from 'discord.js';

export const BRAND = {
  name: 'VELTRI BOT',
  sales: 'VELTRI SALES',
  automod: 'VELTRI AUTOMOD',
  ai: 'VELTRI AI',
} as const;

export const VELTRI_PALETTE = {
  background: '#08080D',
  purple: '#8B5CF6',
  darkPurple: '#4C1D95',
  lavender: '#C4B5FD',
  white: '#F5F3FF',
} as const;

export const COLORS = {
  sales: 0x7c3aed,
  automod: 0xdc2626,
  ai: 0x0ea5e9,
  success: 0x16a34a,
  warning: 0xf59e0b,
  danger: 0xdc2626,
  neutral: 0x475569,
} as const;

export const V2_FLAGS = MessageFlags.IsComponentsV2;
export const V2_EPHEMERAL_FLAGS = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

export const AUTOMOD_MODULES = [
  'anti_spam',
  'anti_flood',
  'anti_raid',
  'anti_link',
  'anti_invite',
  'anti_mention',
  'ai_analysis',
] as const;

export type AutomodModuleKey = (typeof AUTOMOD_MODULES)[number];

export const AUTOMOD_MODULE_DEFINITIONS: Record<
  AutomodModuleKey,
  { label: string; description: string; emoji: string }
> = {
  anti_spam: {
    label: 'Anti-spam',
    description: 'Bloqueia mensagens repetidas em sequência.',
    emoji: '🔁',
  },
  anti_flood: {
    label: 'Anti-flood',
    description: 'Contém excesso de mensagens em pouco tempo.',
    emoji: '🌊',
  },
  anti_raid: {
    label: 'Anti-raid',
    description: 'Detecta entradas em massa e isola contas recentes.',
    emoji: '🚨',
  },
  anti_link: {
    label: 'Anti-link',
    description: 'Remove links enviados por membros.',
    emoji: '🔗',
  },
  anti_invite: {
    label: 'Anti-convite',
    description: 'Remove convites de outros servidores.',
    emoji: '📨',
  },
  anti_mention: {
    label: 'Anti-mention',
    description: 'Limita menções e @everyone/@here abusivos.',
    emoji: '🔔',
  },
  ai_analysis: {
    label: 'Análise por IA',
    description: 'Sinaliza mensagens suspeitas para revisão humana. Nunca pune.',
    emoji: '🤖',
  },
};

export type AutomodLimitKey =
  | 'spam_count'
  | 'spam_window_seconds'
  | 'flood_count'
  | 'flood_window_seconds'
  | 'mention_limit'
  | 'raid_joins'
  | 'raid_window_seconds'
  | 'raid_min_account_age_days';

export interface AutomodLimitDefinition {
  key: AutomodLimitKey;
  label: string;
  description: string;
  min: number;
  max: number;
  unit: string;
  defaultValue: number;
}

export const AUTOMOD_LIMIT_DEFINITIONS: readonly AutomodLimitDefinition[] = [
  {
    key: 'spam_count',
    label: 'Anti-spam: mensagens repetidas',
    description: 'Quantidade de mensagens iguais para caracterizar spam.',
    min: 2,
    max: 30,
    unit: 'mensagens',
    defaultValue: 5,
  },
  {
    key: 'spam_window_seconds',
    label: 'Anti-spam: janela de tempo',
    description: 'Período em que as mensagens repetidas são contadas.',
    min: 2,
    max: 120,
    unit: 'segundos',
    defaultValue: 8,
  },
  {
    key: 'flood_count',
    label: 'Anti-flood: mensagens na janela',
    description: 'Quantidade total de mensagens permitida na janela.',
    min: 3,
    max: 60,
    unit: 'mensagens',
    defaultValue: 10,
  },
  {
    key: 'flood_window_seconds',
    label: 'Anti-flood: janela de tempo',
    description: 'Período em que o volume de mensagens é contado.',
    min: 2,
    max: 120,
    unit: 'segundos',
    defaultValue: 10,
  },
  {
    key: 'mention_limit',
    label: 'Anti-mention: limite de menções',
    description: 'Máximo de menções (usuários, cargos, @everyone/@here) por mensagem.',
    min: 1,
    max: 30,
    unit: 'menções',
    defaultValue: 5,
  },
  {
    key: 'raid_joins',
    label: 'Anti-raid: entradas na janela',
    description: 'Quantidade de entradas que dispara o modo raid.',
    min: 3,
    max: 100,
    unit: 'entradas',
    defaultValue: 8,
  },
  {
    key: 'raid_window_seconds',
    label: 'Anti-raid: janela de tempo',
    description: 'Período em que as entradas são contadas.',
    min: 5,
    max: 600,
    unit: 'segundos',
    defaultValue: 30,
  },
  {
    key: 'raid_min_account_age_days',
    label: 'Anti-raid: idade mínima da conta',
    description: 'Contas mais novas que isso podem ser isoladas durante um raid.',
    min: 0,
    max: 365,
    unit: 'dias',
    defaultValue: 7,
  },
];

export const LIMITS = {
  summaryText: 3500,
  logExcerpt: 280,
  modalTitle: 45,
} as const;
