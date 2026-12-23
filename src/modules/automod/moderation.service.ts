import {
  ContainerBuilder,
  TextDisplayBuilder,
  type GuildMember,
  type Message,
} from 'discord.js';
import type { AutomodAnalysis } from '../../ai/engine/ai.schemas.js';
import { COLORS, V2_FLAGS } from '../../config/constants.js';
import type { LoggingService } from '../../services/logging.service.js';
import { formatDateTime, truncate } from '../../utils/format.js';
import type { AutomodConfigRow, AutomodConfigService } from './automod-config.service.js';
import type { RaidCheckResult } from './anti-raid.js';
import type { RuleViolation, ViolationSeverity } from './types.js';

export interface Escalation {
  key: string;
  timeoutMs: number | null;
  label: string;
}

/**
 * Punições graduais para regras determinísticas de mensagem.
 * priorCount = infrações determinísticas do usuário nas últimas 24h.
 */
export function escalationFor(priorCount: number): Escalation {
  if (priorCount <= 0) return { key: 'aviso', timeoutMs: null, label: 'Aviso com remoção da mensagem' };
  if (priorCount === 1) return { key: 'timeout_5m', timeoutMs: 5 * 60_000, label: 'Timeout de 5 minutos' };
  if (priorCount === 2) return { key: 'timeout_30m', timeoutMs: 30 * 60_000, label: 'Timeout de 30 minutos' };
  return { key: 'timeout_2h', timeoutMs: 120 * 60_000, label: 'Timeout de 2 horas' };
}

const SEVERITY_ORDER: Record<ViolationSeverity, number> = { low: 1, medium: 2, high: 3 };

export function highestSeverity(violations: RuleViolation[]): ViolationSeverity {
  return violations.reduce<ViolationSeverity>(
    (highest, violation) => (SEVERITY_ORDER[violation.severity] > SEVERITY_ORDER[highest] ? violation.severity : highest),
    'low',
  );
}

export interface MessageViolationContext {
  message: Message;
  member: GuildMember;
  violations: RuleViolation[];
  config: AutomodConfigRow;
  excerpt: string;
}

export interface RaidViolationContext {
  member: GuildMember;
  result: RaidCheckResult;
  config: AutomodConfigRow;
}

export interface AiAlertContext {
  guildId: string;
  channelId: string | null;
  userId: string;
  excerpt: string;
  analysis: AutomodAnalysis;
  provider: string;
  model: string;
}

export class ModerationService {
  constructor(
    private readonly configs: AutomodConfigService,
    private readonly logging: LoggingService,
  ) {}

  async applyMessageViolations(context: MessageViolationContext): Promise<{ action: string; timeoutMs: number | null }> {
    const { message, member, violations, config, excerpt } = context;
    const guildId = message.guildId ?? member.guild.id;
    const primary = violations[0];
    if (!primary) return { action: 'nenhuma', timeoutMs: null };

    const reason = violations.map((violation) => violation.reason).join(' | ');
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const priorCount = this.configs.countMessageViolationsSince(guildId, member.id, since);
    const escalation = escalationFor(priorCount);

    let deleted = false;
    let deleteError: string | null = null;
    try {
      await message.delete();
      deleted = true;
    } catch (error) {
      deleteError = error instanceof Error ? error.message : String(error);
    }

    let timeoutApplied = false;
    let timeoutError: string | null = null;
    if (escalation.timeoutMs !== null) {
      try {
        await member.timeout(escalation.timeoutMs, truncate(`VELTRI AUTOMOD: ${reason}`, 480));
        timeoutApplied = true;
      } catch (error) {
        timeoutError = error instanceof Error ? error.message : String(error);
      }
    }

    const action =
      escalation.timeoutMs === null ? 'aviso' : timeoutApplied ? escalation.key : `${escalation.key}_falhou`;

    await this.sendWarningNotice(message, member, primary.reason, escalation, violations);
    this.configs.recordViolation({
      guildId,
      userId: member.id,
      channelId: message.channelId,
      rule: primary.rule,
      action,
      severity: highestSeverity(violations),
      messageExcerpt: excerpt,
      metadata: {
        rules: violations.map((violation) => violation.rule),
        reasons: violations.map((violation) => violation.reason),
        priorCount24h: priorCount,
        escalation: escalation.key,
        deleted,
        deleteError,
        timeoutApplied,
        timeoutError,
        channelId: message.channelId,
        messageId: message.id,
      },
    });

    const parts = [
      `**Regra:** ${violations.map((violation) => violation.rule).join(', ')}`,
      `**Usuário:** <@${member.id}>`,
      `**Motivo:** ${reason}`,
      `**Ação:** ${action}`,
      `**Mensagem removida:** ${deleted ? 'sim' : `não${deleteError ? ` (${truncate(deleteError, 100)})` : ''}`}`,
      ...(escalation.timeoutMs !== null
        ? [`**Timeout:** ${timeoutApplied ? escalation.label : `falhou — ${truncate(timeoutError ?? 'sem permissão', 120)}`}`]
        : []),
    ];
    this.logging.log({
      guildId,
      category: 'automod',
      level: 'warn',
      targetId: member.id,
      message: parts.join('\n'),
      metadata: { rule: primary.rule, action, rules: violations.map((violation) => violation.rule) },
    });

    return { action, timeoutMs: timeoutApplied ? escalation.timeoutMs : null };
  }

  private async sendWarningNotice(
    message: Message,
    member: GuildMember,
    primaryReason: string,
    escalation: Escalation,
    violations: RuleViolation[],
  ): Promise<void> {
    if (!message.channel.isSendable()) return;
    try {
      const container = new ContainerBuilder()
        .setAccentColor(COLORS.warning)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `⚠️ ${member} — sua mensagem foi removida pelo **VELTRI AUTOMOD**.\n**Motivo:** ${primaryReason}\n**Regras:** ${violations
              .map((violation) => violation.rule)
              .join(', ')}\n**Medida:** ${escalation.label}`,
          ),
        );
      const notice = await message.channel.send({
        components: [container],
        flags: V2_FLAGS,
        allowedMentions: { users: [member.id] },
      });
      const timer = setTimeout(() => {
        void notice.delete().catch(() => undefined);
      }, 10_000);
      timer.unref?.();
    } catch (error) {
      this.logging.log({
        guildId: member.guild.id,
        category: 'automod',
        level: 'warn',
        targetId: member.id,
        message: 'Não foi possível enviar o aviso no canal.',
        metadata: { error: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  async applyRaidJoin(context: RaidViolationContext): Promise<{ action: string } | null> {
    const { member, result, config } = context;
    if (!result.triggered && !result.quarantine) return null;

    const guildId = member.guild.id;
    const reason = result.triggered
      ? `Possível raid: ${result.recentJoins} entradas em ${config.raid_window_seconds}s.`
      : 'Entrada de conta recente durante modo raid ativo.';

    let timeoutApplied = false;
    let timeoutError: string | null = null;
    if (result.quarantine) {
      try {
        await member.timeout(10 * 60_000, `VELTRI AUTOMOD anti-raid: ${reason}`);
        timeoutApplied = true;
      } catch (error) {
        timeoutError = error instanceof Error ? error.message : String(error);
      }
    }

    const action = result.quarantine
      ? timeoutApplied
        ? 'timeout_raid_10m'
        : 'timeout_raid_10m_falhou'
      : 'alerta_raid';

    const accountAgeDays = Math.max(0, Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000));
    this.configs.recordViolation({
      guildId,
      userId: member.id,
      channelId: null,
      rule: 'anti_raid',
      action,
      severity: 'high',
      messageExcerpt: `Conta @${member.user.username} (${member.id}), criada há ${accountAgeDays} dia(s).`,
      metadata: {
        triggered: result.triggered,
        raidActive: result.raidActive,
        quarantine: result.quarantine,
        recentJoins: result.recentJoins,
        timeoutApplied,
        timeoutError,
      },
    });

    const lines = [
      result.triggered
        ? `🚨 **Possível raid detectado** — ${result.recentJoins} entradas em ${config.raid_window_seconds}s.`
        : '🚨 **Modo raid ativo** — nova entrada recebida.',
      `**Membro:** <@${member.id}> (conta criada há ${accountAgeDays} dia(s))`,
      result.quarantine
        ? `**Ação:** ${
            timeoutApplied
              ? 'isolado por 10 minutos (conta recente durante raid)'
              : `falha ao isolar — ${truncate(timeoutError ?? 'sem permissão', 120)}`
          }`
        : '**Ação:** alerta para revisão humana (sem punição)',
    ];
    this.logging.log({
      guildId,
      category: 'automod',
      level: 'warn',
      targetId: member.id,
      message: lines.join('\n'),
      metadata: { rule: 'anti_raid', action, recentJoins: result.recentJoins },
    });
    return { action };
  }

  /**
   * A IA nunca pune: apenas registra um alerta para revisão humana.
   */
  recordAiAlert(context: AiAlertContext): number {
    const id = this.configs.recordViolation({
      guildId: context.guildId,
      userId: context.userId,
      channelId: context.channelId,
      rule: 'analise_ia',
      action: 'alerta_para_revisao',
      severity: context.analysis.severity,
      messageExcerpt: context.excerpt,
      metadata: {
        suspicious: context.analysis.suspicious,
        confidence: context.analysis.confidence,
        categories: context.analysis.categories,
        reason: context.analysis.reason,
        provider: context.provider,
        model: context.model,
        punished: false,
      },
    });
    this.logging.log({
      guildId: context.guildId,
      category: 'automod',
      level: 'warn',
      targetId: context.userId,
      message: [
        '🤖 **Alerta de análise por IA — revisão humana recomendada** (nenhuma punição aplicada)',
        `**Usuário:** <@${context.userId}>`,
        `**Severidade:** ${context.analysis.severity} (confiança ${(context.analysis.confidence * 100).toFixed(0)}%)`,
        `**Categorias:** ${context.analysis.categories.join(', ') || 'não informadas'}`,
        `**Motivo:** ${context.analysis.reason}`,
        `**Provedor/modelo:** ${context.provider} / ${context.model}`,
        `**Trecho:** ${truncate(context.excerpt.replace(/\s+/g, ' '), 240)}`,
      ].join('\n'),
      metadata: { rule: 'analise_ia', action: 'alerta_para_revisao', alertId: id, punished: false },
    });
    return id;
  }

  formatRecentViolation(record: {
    id: number;
    rule: string;
    action: string;
    severity: string;
    user_id: string;
    created_at: string;
    message_excerpt: string | null;
  }): string {
    return `#${record.id} • ${formatDateTime(record.created_at)} • **${record.rule}** (${record.severity}) → ${record.action} • <@${record.user_id}>${
      record.message_excerpt ? `\n> ${truncate(record.message_excerpt.replace(/\s+/g, ' '), 120)}` : ''
    }`;
  }
}
