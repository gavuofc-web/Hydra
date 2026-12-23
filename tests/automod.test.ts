import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GuildMember, Message } from 'discord.js';
import { createTestServices, type TestServices } from './helpers.js';
import { SpamTracker } from '../src/modules/automod/anti-spam.js';
import { FloodTracker } from '../src/modules/automod/anti-flood.js';
import { detectInvite, detectLink } from '../src/modules/automod/anti-link.js';
import { countMentions, detectMentionAbuse } from '../src/modules/automod/anti-mention.js';
import { RaidTracker } from '../src/modules/automod/anti-raid.js';
import { escalationFor } from '../src/modules/automod/moderation.service.js';
import { ValidationError } from '../src/utils/errors.js';
import { AutomodService, hasSuspiciousHints } from '../src/modules/automod/automod.service.js';
import { AiUnavailableError } from '../src/ai/health/fallback-manager.js';
import type { AiEngine } from '../src/ai/engine/ai-engine.js';
import { createAiEngine } from '../src/ai/engine/ai-engine.js';
import { testEnv } from './helpers.js';
import { ConfigurationService } from '../src/services/configuration.service.js';
import { LoggingService } from '../src/services/logging.service.js';
import { PermissionsService } from '../src/services/permissions.service.js';

const GUILD = 'guild-a';

let services: TestServices;
afterEach(() => {
  services?.close();
});

describe('Detectores determinísticos do Automod', () => {
  it('anti-spam normaliza conteúdo e respeita janela', () => {
    const tracker = new SpamTracker();
    const base = 1_000_000;
    expect(tracker.check('k', 'Oi, tudo bem?', 3, 5_000, base)).toBe(false);
    expect(tracker.check('k', 'oi tudo bem', 3, 5_000, base + 100)).toBe(false);
    expect(tracker.check('k', 'OI TUDO BEM!!!', 3, 5_000, base + 200)).toBe(true);
    expect(tracker.check('k', 'outra mensagem', 3, 5_000, base + 300)).toBe(false);
    expect(tracker.check('k', 'outra mensagem', 3, 5_000, base + 10_000)).toBe(false);
  });

  it('anti-flood conta mensagens por chave e janela', () => {
    const tracker = new FloodTracker();
    const base = 2_000_000;
    expect(tracker.check('canal:user', 3, 4_000, base)).toBe(false);
    expect(tracker.check('canal:user', 3, 4_000, base + 1_000)).toBe(false);
    expect(tracker.check('canal:user', 3, 4_000, base + 2_000)).toBe(true);
    expect(tracker.check('canal:user', 3, 4_000, base + 10_000)).toBe(false);
    expect(tracker.check('outro:user', 3, 4_000, base + 10_000)).toBe(false);
  });

  it('detecta convites e links', () => {
    expect(detectInvite('Entra no meu servidor https://discord.gg/abc123')).toBe(true);
    expect(detectInvite('discord.com/invite/xyz')).toBe(true);
    expect(detectInvite('discordapp.com/invite/xyz')).toBe(true);
    expect(detectInvite('discord.me/servidor')).toBe(true);
    expect(detectInvite('sem convite aqui')).toBe(false);

    expect(detectLink('Olha isso: https://example.com/pagina')).toBe(true);
    expect(detectLink('www.example.com')).toBe(true);
    expect(detectLink('discord.gg/abc123')).toBe(false);
    expect(detectLink('meu email é teste@example.com')).toBe(false);
  });

  it('detecta abuso de menções e @everyone/@here', () => {
    expect(countMentions('<@123> <@&456>')).toBe(2);
    expect(countMentions('@everyone')).toBe(3);
    expect(detectMentionAbuse('<@1> <@2>', 2)).toBeNull();
    expect(detectMentionAbuse('<@1> <@2> <@3>', 2)).toEqual({ count: 3, massMention: false });
    expect(detectMentionAbuse('olá @everyone', 10)).toEqual({ count: 3, massMention: true });
    expect(detectMentionAbuse('@here', 10)?.massMention).toBe(true);
  });

  it('anti-raid detecta entradas em massa e quarentena contas novas', () => {
    const tracker = new RaidTracker();
    const config = { joins: 3, windowSeconds: 10, minAccountAgeDays: 7 };
    const base = 5_000_000;
    const oldAccount = base - 30 * 86_400_000;
    const youngAccount = base - 86_400_000;

    expect(tracker.recordJoin(GUILD, oldAccount, config, base).triggered).toBe(false);
    expect(tracker.recordJoin(GUILD, oldAccount, config, base + 1000).triggered).toBe(false);
    const third = tracker.recordJoin(GUILD, oldAccount, config, base + 2000);
    expect(third.triggered).toBe(true);
    expect(third.raidActive).toBe(true);
    expect(third.quarantine).toBe(false);

    const youngDuringRaid = tracker.recordJoin(GUILD, youngAccount, config, base + 3000);
    expect(youngDuringRaid.triggered).toBe(false);
    expect(youngDuringRaid.raidActive).toBe(true);
    expect(youngDuringRaid.quarantine).toBe(true);
    expect(tracker.isActive(GUILD, base + 3000)).toBe(true);

    // O modo raid dura pelo menos 60s.
    expect(tracker.isActive(GUILD, base + 70_000)).toBe(false);
    const afterRaid = tracker.recordJoin(GUILD, youngAccount, config, base + 70_000);
    expect(afterRaid.raidActive).toBe(false);
    expect(afterRaid.quarantine).toBe(false);
    tracker.reset(GUILD);
    expect(tracker.isActive(GUILD, base + 3000)).toBe(false);
  });

  it('heurística de mensagens suspeitas exige múltiplos indícios', () => {
    expect(hasSuspiciousHints('oi')).toBe(false);
    expect(hasSuspiciousHints('Ganhe Nitro grátis clicando no link, faça login para resgatar')).toBe(true);
    expect(hasSuspiciousHints('Bom dia pessoal, alguém viu o jogo hoje?')).toBe(false);
  });
});

describe('Configuração e punições do Automod', () => {
  it('inicia desativado com módulos e limites padrão', () => {
    services = createTestServices();
    const config = services.automodConfigs.get(GUILD);
    expect(config.enabled).toBe(0);
    expect(config.anti_spam).toBe(1);
    expect(config.anti_flood).toBe(1);
    expect(config.anti_raid).toBe(1);
    expect(config.anti_link).toBe(1);
    expect(config.anti_invite).toBe(1);
    expect(config.anti_mention).toBe(1);
    expect(config.ai_analysis).toBe(1);
    expect(config.spam_count).toBe(5);
    expect(config.raid_joins).toBe(8);
    expect(services.automodConfigs.isModuleEnabled(config, 'anti_spam')).toBe(false);
    expect(services.automodConfigs.isModuleEnabled(services.automodConfigs.setEnabled(GUILD, true), 'anti_spam')).toBe(
      true,
    );
  });

  it('ativa/desativa módulos e valida limites', () => {
    services = createTestServices();
    services.automodConfigs.ensure(GUILD);
    expect(services.automodConfigs.setModule(GUILD, 'anti_link', false).anti_link).toBe(0);
    expect(() => services.automodConfigs.setModule(GUILD, 'invalido' as never, true)).toThrow(ValidationError);
    expect(services.automodConfigs.updateLimit(GUILD, 'spam_count', 3).spam_count).toBe(3);
    expect(() => services.automodConfigs.updateLimit(GUILD, 'spam_count', 1)).toThrow(ValidationError);
    expect(() => services.automodConfigs.updateLimit(GUILD, 'flood_count', 999)).toThrow(ValidationError);
    expect(() => services.automodConfigs.updateLimit(GUILD, 'nope' as never, 5)).toThrow(ValidationError);
  });

  it('sincroniza canal de logs com guild_settings', () => {
    services = createTestServices();
    services.automodConfigs.setLogChannel(GUILD, '123456789012345678');
    expect(services.automodConfigs.get(GUILD).log_channel_id).toBe('123456789012345678');
    expect(services.config.getLogChannelId(GUILD)).toBe('123456789012345678');
    services.automodConfigs.setLogChannel(GUILD, null);
    expect(services.config.getLogChannelId(GUILD)).toBeNull();
  });

  it('escala punições gradualmente por reincidência em 24h', () => {
    expect(escalationFor(0)).toMatchObject({ key: 'aviso', timeoutMs: null });
    expect(escalationFor(1)).toMatchObject({ key: 'timeout_5m', timeoutMs: 300_000 });
    expect(escalationFor(2)).toMatchObject({ key: 'timeout_30m', timeoutMs: 1_800_000 });
    expect(escalationFor(5)).toMatchObject({ key: 'timeout_2h', timeoutMs: 7_200_000 });
  });

  it('registra violações, estatísticas e ignora alertas de IA na escalação', () => {
    services = createTestServices();
    services.automodConfigs.recordViolation({
      guildId: GUILD,
      userId: 'u1',
      rule: 'anti_spam',
      action: 'aviso',
      severity: 'medium',
      messageExcerpt: 'spam',
    });
    services.automodConfigs.recordViolation({
      guildId: GUILD,
      userId: 'u1',
      rule: 'analise_ia',
      action: 'alerta_para_revisao',
      severity: 'high',
      messageExcerpt: 'suspeito',
    });
    const since = new Date(Date.now() - 86_400_000).toISOString();
    expect(services.automodConfigs.countViolationsSince(GUILD, 'u1', since)).toBe(2);
    expect(services.automodConfigs.countMessageViolationsSince(GUILD, 'u1', since)).toBe(1);
    const stats = services.automodConfigs.getStats(GUILD);
    expect(stats.total).toBe(2);
    expect(stats.today).toBeGreaterThanOrEqual(2);
    expect(stats.last24h).toBeGreaterThanOrEqual(2);
    expect(stats.byRule.map((row) => row.rule)).toContain('anti_spam');
    expect(services.automodConfigs.listViolations(GUILD, 10)).toHaveLength(2);
  });

  it('aplica aviso na primeira infração e timeout na segunda, apagando a mensagem', async () => {
    services = createTestServices();
    const config = services.automodConfigs.get(GUILD);
    const timeout = vi.fn().mockResolvedValue(undefined);
    const removeMessage = vi.fn().mockResolvedValue(undefined);
    const member = {
      id: 'user-1',
      guild: { id: GUILD },
      user: { username: 'user1' },
      toString: () => '<@user-1>',
      timeout,
    } as unknown as GuildMember;
    const message = {
      id: 'msg-1',
      guildId: GUILD,
      channelId: 'chan-1',
      member,
      delete: removeMessage,
      channel: { isSendable: () => false },
    } as unknown as Message;

    const first = await services.moderation.applyMessageViolations({
      message,
      member,
      violations: [{ rule: 'anti_spam', severity: 'medium', reason: 'Spam repetido.' }],
      config,
      excerpt: 'spam',
    });
    expect(first).toEqual({ action: 'aviso', timeoutMs: null });
    expect(removeMessage).toHaveBeenCalledTimes(1);
    expect(timeout).not.toHaveBeenCalled();

    const second = await services.moderation.applyMessageViolations({
      message,
      member,
      violations: [{ rule: 'anti_spam', severity: 'medium', reason: 'Spam repetido.' }],
      config,
      excerpt: 'spam de novo',
    });
    expect(second.action).toBe('timeout_5m');
    expect(second.timeoutMs).toBe(300_000);
    expect(timeout).toHaveBeenCalledWith(300_000, expect.stringContaining('VELTRI AUTOMOD'));
    expect(services.automodConfigs.listViolations(GUILD, 10).map((entry) => entry.action)).toEqual([
      'timeout_5m',
      'aviso',
    ]);
  });

  it('alerta de IA é apenas registrado para revisão, sem punição', () => {
    services = createTestServices();
    const id = services.moderation.recordAiAlert({
      guildId: GUILD,
      channelId: 'chan-1',
      userId: 'user-9',
      excerpt: 'Ganhe nitro grátis',
      analysis: {
        suspicious: true,
        severity: 'high',
        confidence: 0.92,
        categories: ['phishing'],
        reason: 'Possível golpe.',
      },
      provider: 'gemini',
      model: 'auto',
    });
    expect(id).toBeGreaterThan(0);
    const violations = services.automodConfigs.listViolations(GUILD, 5);
    expect(violations[0]).toMatchObject({
      rule: 'analise_ia',
      action: 'alerta_para_revisao',
      user_id: 'user-9',
    });
    expect(violations[0]?.metadata_json).toContain('"punished":false');
  });

  it('serviço de Automod ignora mensagens quando desativado e não pune staff', async () => {
    services = createTestServices();
    const env = testEnv();
    const ai = createAiEngine(env.ai);
    const automod = new AutomodService(
      services.automodConfigs,
      services.moderation,
      new PermissionsService(['admin-role'], ['staff-role']),
      ai,
      services.logs,
    );
    const deleteFn = vi.fn();
    const message = {
      guild: { id: GUILD, name: 'Servidor' },
      author: { bot: false },
      member: {
        id: 'member-1',
        guild: { id: GUILD },
        user: { bot: false, username: 'membro' },
        permissions: { has: () => false },
        roles: { cache: { some: () => false } },
        timeout: vi.fn(),
      },
      content: 'https://discord.gg/raid',
      channelId: 'chan-1',
      delete: deleteFn,
    } as unknown as Message;
    // Desativado por padrão: nada acontece.
    await automod.handleMessage(message);
    expect(deleteFn).not.toHaveBeenCalled();

    // Ativado com anti-invite: membro comum é punido.
    services.automodConfigs.setEnabled(GUILD, true);
    const member = (message as unknown as { member: { timeout: ReturnType<typeof vi.fn> } }).member;
    member.timeout.mockResolvedValue(undefined);
    deleteFn.mockResolvedValue(undefined);
    const channelMock = {
      isSendable: () => true,
      send: vi.fn().mockResolvedValue({ delete: vi.fn().mockResolvedValue(undefined) }),
    };
    (message as unknown as { channel: unknown }).channel = channelMock;
    await automod.handleMessage(message);
    expect(deleteFn).toHaveBeenCalledTimes(1);
    expect(services.automodConfigs.listViolations(GUILD, 5)[0]?.rule).toBe('anti_invite');

    // Staff configurada é isenta.
    const staffMessage = {
      ...message,
      member: {
        ...member,
        roles: { cache: { some: (fn: (role: { id: string }) => boolean) => fn({ id: 'staff-role' }) } },
      },
      content: 'convite interno https://discord.gg/interno',
    } as unknown as Message;
    deleteFn.mockClear();
    await automod.handleMessage(staffMessage);
    expect(deleteFn).not.toHaveBeenCalled();
  });

  it('não chama IA para mensagem comum e tolera IA indisponível em mensagem suspeita', async () => {
    services = createTestServices();
    const env = testEnv();
    const unavailableAi = {
      analyzeMessage: vi.fn().mockRejectedValue(new AiUnavailableError('automod_analyzer', [])),
    } as unknown as AiEngine;
    const automod = new AutomodService(
      services.automodConfigs,
      services.moderation,
      new PermissionsService([], []),
      unavailableAi,
      services.logs,
    );
    services.automodConfigs.setEnabled(GUILD, true);
    services.automodConfigs.setModule(GUILD, 'anti_link', false);
    services.automodConfigs.setModule(GUILD, 'anti_invite', false);

    const makeMessage = (content: string) =>
      ({
        guild: { id: GUILD, name: 'Servidor' },
        author: { bot: false },
        member: {
          id: 'member-ai',
          guild: { id: GUILD },
          user: { bot: false, username: 'membro-ai' },
          permissions: { has: () => false },
          roles: { cache: { some: () => false } },
          timeout: vi.fn(),
        },
        content,
        channelId: 'chan-ai',
        delete: vi.fn(),
        channel: { isSendable: () => false },
      }) as unknown as Message;

    await automod.handleMessage(makeMessage('Bom dia, tudo certo por aqui?'));
    expect(unavailableAi.analyzeMessage).not.toHaveBeenCalled();

    await automod.handleMessage(makeMessage('Ganhe Nitro grátis clicando e faça login urgente'));
    // A análise é assíncrona (fire-and-forget); aguarda o próximo tick.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unavailableAi.analyzeMessage).toHaveBeenCalledTimes(1);
    // Sem IA, nenhuma punição foi aplicada pela análise e nenhum alerta foi gravado.
    expect(services.automodConfigs.listViolations(GUILD, 10)).toHaveLength(0);

    // Cooldown por usuário evita chamadas repetidas.
    await automod.handleMessage(makeMessage('Ganhe Nitro grátis clicando e faça login urgente'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unavailableAi.analyzeMessage).toHaveBeenCalledTimes(1);
    expect(env.ai.profiles.automod_analyzer.candidates).toHaveLength(0);
  });
});
