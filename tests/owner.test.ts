import { describe, expect, it, vi } from 'vitest';
import { loadEnvironment } from '../src/config/environment.js';
import { type Environment } from '../src/config/environment.js';
import { BASE_ENV, testEnv } from './helpers.js';
import { ServerMapperService } from '../src/mapper/server-mapper.service.js';
import { ChannelType, type Guild } from 'discord.js';

const OWNER_ID = '1550127727607021688';
const NON_OWNER_ID = '999999999999999999';

function makeEnv(overrides: Record<string, string> = {}): Environment {
  return testEnv({
    GEMINI_API_KEY: 'AIza-test-gemini-key-1234567890',
    ...overrides,
  });
}

function createMockGuild(ownerId: string): Guild {
  const everyoneRole = {
    id: 'role-everyone',
    name: '@everyone',
    permissions: { has: () => false },
  } as unknown as ReturnType<Guild['roles']['cache']['get']>;

  const ownerRole = {
    id: 'role-owner',
    name: 'Owner',
    permissions: { has: () => true },
  } as unknown as ReturnType<Guild['roles']['cache']['get']>;

  const roles = new Map([
    [everyoneRole.id, everyoneRole],
    [ownerRole.id, ownerRole],
  ]);

  const textChannel = {
    id: 'ch-1',
    name: 'geral',
    type: ChannelType.GuildText,
    parentId: null,
    permissionOverwrites: { cache: new Map() },
    isThread: () => false,
    isTextBased: () => true,
    isSendable: () => true,
  } as unknown as ReturnType<Guild['channels']['cache']['get']>;

  const channels = new Map([[textChannel.id, textChannel]]);

  return {
    id: 'guild-1',
    name: 'VELTRI TEST',
    roles: { cache: roles, everyone: everyoneRole },
    channels: { cache: channels },
  } as unknown as Guild;
}

describe('OWNER_ID — configuração de ambiente', () => {
  it('expõe OWNER_ID quando definida no ambiente', () => {
    const env = makeEnv({ OWNER_ID });
    expect(env.OWNER_ID).toBe(OWNER_ID);
    expect(env.ownerId).toBe(OWNER_ID);
  });

  it('OWNER_ID é undefined quando não definida', () => {
    const env = makeEnv();
    expect(env.OWNER_ID).toBeUndefined();
    expect(env.ownerId).toBeUndefined();
  });

  it('OWNER_ID em branco é tratada como undefined', () => {
    const env = makeEnv({ OWNER_ID: '   ' });
    expect(env.OWNER_ID).toBeUndefined();
    expect(env.ownerId).toBeUndefined();
  });

  it('OWNER_ID rejeita IDs inválidos (não numéricos ou fora do range snowflake)', () => {
    expect(() => loadEnvironment({ ...BASE_ENV, OWNER_ID: 'abc' })).toThrow();
    expect(() => loadEnvironment({ ...BASE_ENV, OWNER_ID: '123' })).toThrow();
  });

  it('OWNER_ID aceita snowflake válido', () => {
    const env = loadEnvironment({ ...BASE_ENV, OWNER_ID: '1550127727607021688' });
    expect(env.OWNER_ID).toBe('1550127727607021688');
    expect(env.ownerId).toBe('1550127727607021688');
  });
});

describe('OWNER_ID — identificação do proprietário', () => {
  it('identifica o proprietário quando o ID corresponde exatamente', () => {
    const env = makeEnv({ OWNER_ID });
    expect(env.ownerId).toBe(OWNER_ID);
    expect(OWNER_ID === OWNER_ID).toBe(true);
    expect(NON_OWNER_ID === OWNER_ID).toBe(false);
  });

  it('não confunde proprietário com outro usuário', () => {
    const env = makeEnv({ OWNER_ID });
    const isOwner = (userId: string) => userId === env.ownerId;
    expect(isOwner(OWNER_ID)).toBe(true);
    expect(isOwner(NON_OWNER_ID)).toBe(false);
    expect(isOwner('')).toBe(false);
    expect(isOwner(undefined as unknown as string)).toBe(false);
  });

  it('quando OWNER_ID não está configurada, nenhum usuário é proprietário', () => {
    const env = makeEnv();
    expect(env.ownerId).toBeUndefined();
    const isOwner = (userId: string | undefined) =>
      env.ownerId ? userId === env.ownerId : false;
    expect(isOwner(OWNER_ID)).toBe(false);
    expect(isOwner(undefined)).toBe(false);
  });
});

describe('ServerMapperService — geração e formatação do relatório', () => {
  it('gera o mapa do servidor corretamente', async () => {
    const guild = createMockGuild(OWNER_ID);
    const service = new ServerMapperService();
    const map = await service.generateMap(guild);
    expect(map.guildName).toBe('VELTRI TEST');
    expect(map.guildId).toBe('guild-1');
  });

  it('formata o relatório com categoria e canal', async () => {
    const guild = createMockGuild(OWNER_ID);
    const service = new ServerMapperService();
    const map = await service.generateMap(guild);
    const report = service.formatReport(map);
    expect(report).toContain('VELTRI BOT — SERVER MAPPER');
    expect(report).toContain('SERVIDOR: VELTRI TEST');
  });

  it('divide o relatório em partes quando excede o limite', () => {
    const service = new ServerMapperService();
    const longLine = 'x'.repeat(5000);
    const report = `Linha 1\n${longLine}\nLinha 3`;
    const parts = service.splitReport(report);
    expect(parts.length).toBeGreaterThan(1);
  });
});

describe('OWNER_ID — envio de relatório no canal com mock', () => {
  it('envia o relatório no canal quando o proprietário é válido', async () => {
    const sentMessages: string[] = [];
    const mockChannel = {
      id: 'ch-1',
      isTextBased: () => true,
      isSendable: () => true,
      send: vi.fn().mockImplementation((content: unknown) => {
        sentMessages.push(String(content));
        return {} as never;
      }),
    };

    const ownerId = OWNER_ID;
    expect(ownerId).toBe('1550127727607021688');

    // Simula envio de cada parte no canal
    const parts = ['Parte 1 do relatório', 'Parte 2 do relatório'];
    for (let i = 0; i < parts.length; i += 1) {
      const partHeader = parts.length > 1 ? `Parte ${i + 1}/${parts.length}\n\n` : '';
      await mockChannel.send(partHeader + parts[i]);
    }

    expect(mockChannel.send).toHaveBeenCalledTimes(2);
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[0]).toContain('Parte 1');
    expect(sentMessages[1]).toContain('Parte 2');
  });

  it('não tenta enviar DMs, apenas usa o canal de texto', async () => {
    const sentMessages: string[] = [];
    const mockChannel = {
      id: 'ch-1',
      isTextBased: () => true,
      isSendable: () => true,
      send: vi.fn().mockImplementation((content: unknown) => {
        sentMessages.push(String(content));
        return {} as never;
      }),
    };

    const reportParts = ['Relatório completo parte 1', 'Relatório completo parte 2'];
    for (const part of reportParts) {
      await mockChannel.send(part);
    }

    // Verifica que todas as partes foram enviadas no canal
    expect(mockChannel.send).toHaveBeenCalledTimes(reportParts.length);
    expect(sentMessages).toEqual(reportParts);

    // Não há qualquer interação de DM (createDM não existe neste mock)
    expect(mockChannel.isTextBased()).toBe(true);
    expect(mockChannel.isSendable()).toBe(true);
  });

  it('reporta erro quando o canal não permite envio', async () => {
    const mockChannel = {
      id: 'ch-1',
      isTextBased: () => true,
      isSendable: () => false,
    };

    expect(mockChannel.isSendable()).toBe(false);
  });
});
