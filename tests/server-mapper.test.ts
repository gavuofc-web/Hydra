import { describe, expect, it } from 'vitest';
import { ChannelType, type Guild, type Role } from 'discord.js';
import {
  buildServerMap,
  formatServerMapReport,
  splitReportIntoParts,
} from '../src/mapper/server-mapper.service.js';
import { ServerMapperService } from '../src/mapper/server-mapper.service.js';

function createMockRole(id: string, name: string, administrator = false): Role {
  return {
    id,
    name,
    permissions: {
      has: (permission: string) => administrator && permission === 'Administrator',
    },
  } as unknown as Role;
}

function createMockTextChannel(
  id: string,
  name: string,
  type: number,
  overrides: { parentId?: string; permissionOverwrites?: Map<string, any> } = {},
) {
  return {
    id,
    name,
    type,
    parentId: overrides.parentId ?? null,
    permissionOverwrites: {
      cache: overrides.permissionOverwrites ?? new Map(),
    },
    isThread: () => false,
    isTextBased: () => true,
    isSendable: () => true,
  } as unknown as ReturnType<Guild['channels']['cache']['get']>;
}

function createMockGuild(overrides: {
  name?: string;
  id?: string;
  everyoneId?: string;
  roles?: Array<{ id: string; name: string; administrator?: boolean }>;
  channels?: ReturnType<Guild['channels']['cache']['get']>[];
}): Guild {
  const everyoneId = overrides.everyoneId ?? 'role-everyone';
  const roles = new Map<string, Role>();
  roles.set(everyoneId, createMockRole(everyoneId, '@everyone'));
  for (const r of overrides.roles ?? []) {
    roles.set(r.id, createMockRole(r.id, r.name, r.administrator));
  }
  const channels = new Map<string, ReturnType<Guild['channels']['cache']['get']>>();
  for (const c of overrides.channels ?? []) {
    channels.set(c.id, c);
  }
  return {
    id: overrides.id ?? '123456789012345678',
    name: overrides.name ?? 'VELTRI TEST',
    roles: {
      cache: roles,
      everyone: roles.get(everyoneId)!,
    },
    channels: { cache: channels },
  } as unknown as Guild;
}

describe('ServerMapperService — buildServerMap', () => {
  it('servidor sem categorias e sem canais', () => {
    const guild = createMockGuild({ channels: [] });
    const map = buildServerMap(guild);
    expect(map.categories).toEqual([]);
    expect(map.uncategorizedChannels).toEqual([]);
    expect(map.guildName).toBe('VELTRI TEST');
  });

  it('servidor com várias categorias e canais', () => {
    const cat1 = createMockTextChannel('cat1', 'INFORMAÇÕES', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'regras', ChannelType.GuildText, { parentId: 'cat1' });
    const ch2 = createMockTextChannel(
      'ch2',
      'anúncios',
      ChannelType.GuildAnnouncement,
      { parentId: 'cat1' },
    );

    const cat2 = createMockTextChannel('cat2', 'VOZ', ChannelType.GuildCategory);
    const ch3 = createMockTextChannel('ch3', 'geral', ChannelType.GuildVoice, { parentId: 'cat2' });

    const guild = createMockGuild({ channels: [cat1, ch1, ch2, cat2, ch3] });
    const map = buildServerMap(guild);

    expect(map.categories).toHaveLength(2);
    expect(map.categories[0].name).toBe('INFORMAÇÕES');
    expect(map.categories[0].channels).toHaveLength(2);
    expect(map.categories[1].name).toBe('VOZ');
    expect(map.categories[1].channels).toHaveLength(1);
    expect(map.uncategorizedChannels).toHaveLength(0);
  });

  it('diferentes tipos de canais são identificados corretamente', () => {
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const channels = [
      createMockTextChannel('t1', 'texto', ChannelType.GuildText, { parentId: 'cat1' }),
      createMockTextChannel('v1', 'voz', ChannelType.GuildVoice, { parentId: 'cat1' }),
      createMockTextChannel(
        'a1',
        'anuncio',
        ChannelType.GuildAnnouncement,
        { parentId: 'cat1' },
      ),
      createMockTextChannel('f1', 'forum', ChannelType.GuildForum, { parentId: 'cat1' }),
      createMockTextChannel('s1', 'stage', ChannelType.GuildStageVoice, { parentId: 'cat1' }),
    ];
    const guild = createMockGuild({ channels: [cat, ...channels] });
    const map = buildServerMap(guild);

    const types = map.categories[0].channels.map((c) => c.type);
    expect(types).toContain('TEXT');
    expect(types).toContain('VOICE');
    expect(types).toContain('ANNOUNCEMENT');
    expect(types).toContain('FORUM');
    expect(types).toContain('STAGE');
  });

  it('canais sem categoria ficam em uncategorizedChannels', () => {
    const ch1 = createMockTextChannel('ch1', 'sem-cat', ChannelType.GuildText);
    const guild = createMockGuild({ channels: [ch1] });
    const map = buildServerMap(guild);
    expect(map.uncategorizedChannels).toHaveLength(1);
    expect(map.uncategorizedChannels[0].name).toBe('sem-cat');
    expect(map.uncategorizedChannels[0].categoryId).toBeNull();
  });

  it('canais thread são ignorados', () => {
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const thread = {
      id: 'thread1',
      name: 'thread',
      type: ChannelType.GuildText,
      parentId: 'cat1',
      permissionOverwrites: { cache: new Map() },
      isThread: () => true,
    } as unknown;
    const ch1 = createMockTextChannel('ch1', 'normal', ChannelType.GuildText, { parentId: 'cat1' });
    const guild = createMockGuild({ channels: [cat, thread, ch1] });
    const map = buildServerMap(guild);
    expect(map.categories[0].channels).toHaveLength(1);
    expect(map.categories[0].channels[0].name).toBe('normal');
  });
});

describe('ServerMapperService — permissões de canais', () => {
  it('cargos com allow explícito em ViewChannel são listados como acesso permitido', () => {
    const overwrites = new Map();
    overwrites.set('role-allow', {
      id: 'role-allow',
      type: 0,
      allow: new Set(['ViewChannel']),
      deny: new Set(),
    });
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'canal', ChannelType.GuildText, {
      parentId: 'cat1',
      permissionOverwrites: overwrites,
    });
    const guild = createMockGuild({
      roles: [{ id: 'role-allow', name: 'Membro' }],
      channels: [cat, ch1],
    });
    const map = buildServerMap(guild);
    const canal = map.categories[0].channels[0];
    expect(canal.accessAllowed).toContain('@Membro');
  });

  it('cargos com deny explícito em ViewChannel são listados como acesso negado', () => {
    const overwrites = new Map();
    overwrites.set('role-deny', {
      id: 'role-deny',
      type: 0,
      allow: new Set(),
      deny: new Set(['ViewChannel']),
    });
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'canal', ChannelType.GuildText, {
      parentId: 'cat1',
      permissionOverwrites: overwrites,
    });
    const guild = createMockGuild({
      roles: [{ id: 'role-deny', name: 'Visitante' }],
      channels: [cat, ch1],
    });
    const map = buildServerMap(guild);
    const canal = map.categories[0].channels[0];
    expect(canal.accessDenied).toContain('@Visitante');
  });

  it('cargo com Administrator é identificado', () => {
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'canal', ChannelType.GuildText, { parentId: 'cat1' });
    const guild = createMockGuild({
      roles: [{ id: 'role-admin', name: 'Admin', administrator: true }],
      channels: [cat, ch1],
    });
    const map = buildServerMap(guild);
    expect(map.categories[0].channels[0].administratorRoles).toContain('@Admin');
  });

  it('@everyone sem sobrescrita é reportado como inherited', () => {
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'canal', ChannelType.GuildText, { parentId: 'cat1' });
    const guild = createMockGuild({
      roles: [{ id: 'role-everyone', name: '@everyone', administrator: false }],
      channels: [cat, ch1],
    });
    const map = buildServerMap(guild);
    expect(map.categories[0].channels[0].everyoneAccess).toBe('inherited');
  });

  it('@everyone com allow explícito é reportado como allowed', () => {
    const overwrites = new Map();
    overwrites.set('role-everyone', {
      id: 'role-everyone',
      type: 0,
      allow: new Set(['ViewChannel']),
      deny: new Set(),
    });
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'canal', ChannelType.GuildText, {
      parentId: 'cat1',
      permissionOverwrites: overwrites,
    });
    const guild = createMockGuild({
      roles: [{ id: 'role-everyone', name: '@everyone' }],
      channels: [cat, ch1],
    });
    const map = buildServerMap(guild);
    expect(map.categories[0].channels[0].everyoneAccess).toBe('allowed');
  });
});

describe('ServerMapperService — formatServerMapReport', () => {
  it('gera relatório formatado com categoria e canal', () => {
    const cat = createMockTextChannel('cat1', 'INFORMAÇÕES', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'regras', ChannelType.GuildText, { parentId: 'cat1' });
    const guild = createMockGuild({ channels: [cat, ch1] });
    const map = buildServerMap(guild);
    const report = formatServerMapReport(map);

    expect(report).toContain('VELTRI BOT — SERVER MAPPER');
    expect(report).toContain('SERVIDOR: VELTRI TEST');
    expect(report).toContain('CATEGORIA: INFORMAÇÕES');
    expect(report).toContain('CATEGORY_ID: cat1');
    expect(report).toContain('CANAL: # regras');
    expect(report).toContain('CHANNEL_ID: ch1');
    expect(report).toContain('TIPO: TEXT');
  });

  it('relatório vazio quando não há canais', () => {
    const guild = createMockGuild({ channels: [] });
    const map = buildServerMap(guild);
    const report = formatServerMapReport(map);
    expect(report).toContain('Nenhum canal encontrado no servidor.');
  });
});

describe('ServerMapperService — splitReportIntoParts', () => {
  it('divide relatório grande em partes menores', () => {
    const longLine = 'x'.repeat(5000);
    const report = `Linha 1\n${longLine}\nLinha 3`;
    const parts = splitReportIntoParts(report, 1000);
    expect(parts.length).toBeGreaterThan(1);
    const joined = parts.join('\n');
    expect(joined).toContain('Linha 1');
    expect(joined).toContain('Linha 3');
  });

  it('relatório curto não é dividido', () => {
    const report = 'Linha curta';
    const parts = splitReportIntoParts(report, 1000);
    expect(parts).toEqual(['Linha curta']);
  });
});

describe('ServerMapperService — classe', () => {
  it('gera mapa e formata relatório', async () => {
    const cat = createMockTextChannel('cat1', 'CAT', ChannelType.GuildCategory);
    const ch1 = createMockTextChannel('ch1', 'canal', ChannelType.GuildText, { parentId: 'cat1' });
    const guild = createMockGuild({ name: 'VELTRI TEST', channels: [cat, ch1] });
    const service = new ServerMapperService();
    const map = await service.generateMap(guild);
    expect(map.guildName).toBe('VELTRI TEST');
    const report = service.formatReport(map);
    expect(report).toContain('CAT');
    const parts = service.splitReport(report);
    expect(parts.length).toBeGreaterThanOrEqual(1);
  });
});
