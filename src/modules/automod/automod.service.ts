import { PermissionFlagsBits, type GuildMember, type Message, type PartialMessage } from 'discord.js';
import type { AiEngine } from '../../ai/engine/ai-engine.js';
import type { LoggingService } from '../../services/logging.service.js';
import type { PermissionsService } from '../../services/permissions.service.js';
import { truncate } from '../../utils/format.js';
import { logger } from '../../utils/logger.js';
import { SpamTracker } from './anti-spam.js';
import { FloodTracker } from './anti-flood.js';
import { detectInvite, detectLink } from './anti-link.js';
import { detectMentionAbuse } from './anti-mention.js';
import { RaidTracker } from './anti-raid.js';
import type { AutomodConfigService } from './automod-config.service.js';
import { ModerationService } from './moderation.service.js';
import type { RuleViolation } from './types.js';

const SUSPICIOUS_HINTS = [
  /\bnitro\b/i,
  /\bgr[aá]tis\b/i,
  /\bganh(e|ar|ou)\b/i,
  /\bclique\b/i,
  /\b(pix|cripto|bitcoin|usdt|investimento|rendimento)\b/i,
  /\b(senha|login|token|conta|verifica[cç][aã]o|2fa|c[oó]digo)\b/i,
  /\b(urgente|limitado|promo[cç][aã]o|sorteio|brinde)\b/i,
  /\b(discord\.gg|bit\.ly|tinyurl|encurtador)\b/i,
];

const AI_COOLDOWN_MS = 2 * 60_000;

export function hasSuspiciousHints(content: string): boolean {
  const text = content.trim();
  if (text.length < 8) return false;
  let hits = 0;
  for (const pattern of SUSPICIOUS_HINTS) {
    if (pattern.test(text)) hits += 1;
  }
  return hits >= 2;
}

export class AutomodService {
  private readonly spam = new SpamTracker();
  private readonly flood = new FloodTracker();
  private readonly raid = new RaidTracker();
  private readonly aiCooldowns = new Map<string, number>();
  private readonly log = logger.child('automod');

  constructor(
    private readonly configs: AutomodConfigService,
    private readonly moderation: ModerationService,
    private readonly permissions: PermissionsService,
    private readonly ai: AiEngine,
    private readonly logging: LoggingService,
  ) {}

  /** Staff, administradores e o dono do servidor não são punidos pelas regras automáticas. */
  isExempt(member: GuildMember): boolean {
    if (member.id === member.guild.ownerId) return true;
    if (member.user.bot) return true;
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
    if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
    if (member.permissions.has(PermissionFlagsBits.ManageMessages)) return true;
    return this.permissions.isStaff(member);
  }

  async handleMessage(message: Message | PartialMessage): Promise<void> {
    if (!message.guild || !message.author || message.author.bot) return;
    if (!message.member) return;
    const guildId = message.guild.id;
    const config = this.configs.get(guildId);
    if (config.enabled !== 1) return;
    if (this.isExempt(message.member)) return;

    const content = message.content ?? '';
    const member = message.member;
    const key = `${guildId}:${message.channelId}:${member.id}`;
    const now = Date.now();
    const violations: RuleViolation[] = [];

    if (config.anti_invite === 1 && detectInvite(content)) {
      violations.push({
        rule: 'anti_invite',
        severity: 'high',
        reason: 'Convite de servidor não permitido.',
      });
    } else if (config.anti_link === 1 && detectLink(content)) {
      violations.push({
        rule: 'anti_link',
        severity: 'medium',
        reason: 'Link não permitido para membros.',
      });
    }

    if (config.anti_mention === 1) {
      const mention = detectMentionAbuse(content, config.mention_limit);
      if (mention) {
        violations.push({
          rule: 'anti_mention',
          severity: mention.massMention ? 'high' : 'medium',
          reason: mention.massMention
            ? 'Menção coletiva (@everyone/@here) não permitida para membros.'
            : `${mention.count} menções em uma única mensagem (limite ${config.mention_limit}).`,
        });
      }
    }

    if (config.anti_spam === 1 && content.trim().length > 0) {
      if (this.spam.check(key, content, config.spam_count, config.spam_window_seconds * 1000, now)) {
        violations.push({
          rule: 'anti_spam',
          severity: 'medium',
          reason: `Mensagem repetida ${config.spam_count} vezes em ${config.spam_window_seconds}s.`,
        });
      }
    }

    if (config.anti_flood === 1) {
      if (this.flood.check(key, config.flood_count, config.flood_window_seconds * 1000, now)) {
        violations.push({
          rule: 'anti_flood',
          severity: 'medium',
          reason: `${config.flood_count} mensagens em ${config.flood_window_seconds}s.`,
        });
      }
    }

    if (violations.length > 0) {
      const primary = violations[0];
      if (!primary) return;
      const excerpt = truncate(content.replace(/\s+/g, ' '), 280);
      try {
        await this.moderation.applyMessageViolations({
          message: message as Message,
          member,
          violations,
          config,
          excerpt,
        });
      } catch (error) {
        this.logging.log({
          guildId,
          category: 'automod',
          level: 'error',
          targetId: member.id,
          message: 'Falha ao aplicar punição do Automod.',
          metadata: { error: error instanceof Error ? error.message : String(error) },
        });
      }
    }

    if (config.ai_analysis === 1 && hasSuspiciousHints(content)) {
      this.scheduleAiAnalysis({
        guildId,
        guildName: message.guild.name,
        channelId: message.channelId ?? null,
        userId: member.id,
        content,
      });
    }
  }

  private scheduleAiAnalysis(input: {
    guildId: string;
    guildName: string;
    channelId: string | null;
    userId: string;
    content: string;
  }): void {
    const key = `${input.guildId}:${input.userId}`;
    const now = Date.now();
    const nextAllowed = this.aiCooldowns.get(key) ?? 0;
    if (now < nextAllowed) return;
    this.aiCooldowns.set(key, now + AI_COOLDOWN_MS);
    if (this.aiCooldowns.size > 5_000) {
      for (const [entryKey, expiresAt] of this.aiCooldowns) {
        if (expiresAt <= now) this.aiCooldowns.delete(entryKey);
      }
    }

    void (async () => {
      try {
        const result = await this.ai.analyzeMessage({
          guildName: input.guildName,
          excerpt: input.content,
          context: 'Mensagem pública enviada em servidor Discord.',
        });
        const analysis = result.data;
        if (analysis.suspicious) {
          this.moderation.recordAiAlert({
            guildId: input.guildId,
            channelId: input.channelId,
            userId: input.userId,
            excerpt: truncate(input.content.replace(/\s+/g, ' '), 280),
            analysis,
            provider: result.provider,
            model: result.model,
          });
        }
      } catch (error) {
        this.log.debug('Análise por IA indisponível para mensagem suspeita.', {
          guildId: input.guildId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  }

  async handleMemberJoin(member: GuildMember): Promise<{ action: string } | null> {
    if (member.user.bot) return null;
    const guildId = member.guild.id;
    const config = this.configs.get(guildId);
    if (config.enabled !== 1 || config.anti_raid !== 1) return null;

    const result = this.raid.recordJoin(
      guildId,
      member.user.createdTimestamp,
      {
        joins: config.raid_joins,
        windowSeconds: config.raid_window_seconds,
        minAccountAgeDays: config.raid_min_account_age_days,
      },
    );
    if (!result.triggered && !result.quarantine) return null;
    return this.moderation.applyRaidJoin({ member, result, config });
  }

  resetRuntimeState(): void {
    this.spam.clear();
    this.flood.clear();
    this.raid.reset();
    this.aiCooldowns.clear();
  }

  isRaidActive(guildId: string): boolean {
    return this.raid.isActive(guildId);
  }
}
