import {
  ChannelType,
  type CategoryChannel,
  type Guild,
  type GuildChannel,
  type Role,
} from 'discord.js';
import { formatDateTime } from '../utils/format.js';
import { logger } from '../utils/logger.js';

const log = logger.child('server-mapper');

const DISCORD_MESSAGE_LIMIT = 1_900;

type ChannelEntry = {
  id: string;
  name: string;
  type: string;
  categoryId: string | null;
  categoryName: string | null;
  parentId: string | null;
  accessAllowed: string[];
  accessDenied: string[];
  everyoneAccess: 'allowed' | 'denied' | 'inherited' | 'indeterminate';
  administratorRoles: string[];
};

type CategoryEntry = {
  id: string;
  name: string;
  channels: ChannelEntry[];
};

type ServerMap = {
  guildName: string;
  guildId: string;
  categories: CategoryEntry[];
  uncategorizedChannels: ChannelEntry[];
  generatedAt: string;
};

function channelTypeName(channel: GuildChannel): string {
  switch (channel.type) {
    case ChannelType.GuildText:
      return 'TEXT';
    case ChannelType.GuildVoice:
      return 'VOICE';
    case ChannelType.GuildAnnouncement:
      return 'ANNOUNCEMENT';
    case ChannelType.GuildForum:
      return 'FORUM';
    case ChannelType.GuildStageVoice:
      return 'STAGE';
    default:
      return String(channel.type);
  }
}

function roleMention(guild: Guild, roleId: string): string {
  const role = guild.roles.cache.get(roleId);
  if (role) return `@${role.name}`;
  return `@${roleId}`;
}

function isTextBasedChannel(
  channel: GuildChannel,
): channel is Extract<GuildChannel, { permissionOverwrites: { cache: Map<string, any> } }> {
  return (
    channel.type === ChannelType.GuildText ||
    channel.type === ChannelType.GuildAnnouncement ||
    channel.type === ChannelType.GuildForum ||
    channel.type === ChannelType.GuildStageVoice ||
    channel.type === ChannelType.GuildVoice
  );
}

function getCategory(
  channel: GuildChannel,
  categories: Map<string, CategoryEntry>,
): { category: CategoryEntry | null; parentId: string | null } {
  if (channel.type === ChannelType.GuildCategory) {
    return { category: null, parentId: null };
  }
  const parentId = (channel as GuildChannel & { parentId?: string | null }).parentId ?? null;
  if (!parentId) return { category: null, parentId: null };
  const category = categories.get(parentId);
  return { category: category ?? null, parentId };
}

function computeChannelPermissions(
  guild: Guild,
  channel: GuildChannel,
  categories: Map<string, CategoryEntry>,
): ChannelEntry {
  const { category, parentId } = getCategory(channel, categories);

  const allowedRoles: string[] = [];
  const deniedRoles: string[] = [];

  if (isTextBasedChannel(channel)) {
    for (const overwrite of channel.permissionOverwrites.cache.values()) {
      if (overwrite.type !== 0) continue; // 0 = Role
      const role = guild.roles.cache.get(overwrite.id);
      if (!role) continue;

      const allowView = overwrite.allow.has('ViewChannel');
      const denyView = overwrite.deny.has('ViewChannel');

      if (allowView && !denyView) {
        allowedRoles.push(role.id);
      }
      if (denyView && !allowView) {
        deniedRoles.push(role.id);
      }
    }
  }

  let everyoneAccess: 'allowed' | 'denied' | 'inherited' | 'indeterminate' = 'inherited';
  if (isTextBasedChannel(channel)) {
    const everyoneOverwrite = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
    if (everyoneOverwrite) {
      if (everyoneOverwrite.allow.has('ViewChannel') && !everyoneOverwrite.deny.has('ViewChannel')) {
        everyoneAccess = 'allowed';
      } else if (everyoneOverwrite.deny.has('ViewChannel') && !everyoneOverwrite.allow.has('ViewChannel')) {
        everyoneAccess = 'denied';
      } else {
        everyoneAccess = 'indeterminate';
      }
    }
  }

  const administratorRoles: string[] = [];
  for (const role of guild.roles.cache.values()) {
    if (role.id === guild.roles.everyone.id) continue;
    if (role.permissions.has('Administrator')) {
      administratorRoles.push(role.id);
    }
  }

  return {
    id: channel.id,
    name: channel.name,
    type: channelTypeName(channel),
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    parentId,
    accessAllowed: allowedRoles.map((rid) => roleMention(guild, rid)),
    accessDenied: deniedRoles.map((rid) => roleMention(guild, rid)),
    everyoneAccess,
    administratorRoles: administratorRoles.map((rid) => roleMention(guild, rid)),
  };
}

export function buildServerMap(guild: Guild): ServerMap {
  const categories = new Map<string, CategoryEntry>();
  const uncategorized: ChannelEntry[] = [];

  for (const channel of guild.channels.cache.values()) {
    if (channel.type === ChannelType.GuildCategory) {
      categories.set(channel.id, { id: channel.id, name: channel.name, channels: [] });
    }
  }

  for (const channel of guild.channels.cache.values()) {
    if (channel.type === ChannelType.GuildCategory) continue;
    // Pular threads: não são canais independentes para fins de mapeamento
    if (channel.isThread?.()) continue;
    const entry = computeChannelPermissions(guild, channel as GuildChannel, categories);
    const { category, parentId } = getCategory(channel as GuildChannel, categories);
    if (category && parentId) {
      category.channels.push(entry);
    } else {
      uncategorized.push(entry);
    }
  }

  for (const cat of categories.values()) {
    cat.channels.sort((a, b) => a.name.localeCompare(b.name));
  }
  uncategorized.sort((a, b) => a.name.localeCompare(b.name));

  const sortedCategories = [...categories.values()].sort((a, b) => a.name.localeCompare(b.name));

  return {
    guildName: guild.name,
    guildId: guild.id,
    categories: sortedCategories,
    uncategorizedChannels: uncategorized,
    generatedAt: new Date().toISOString(),
  };
}

export function formatServerMapReport(serverMap: ServerMap): string {
  const lines: string[] = [];

  lines.push('VELTRI BOT — SERVER MAPPER');
  lines.push('');
  lines.push(`SERVIDOR: ${serverMap.guildName}`);
  lines.push(`ID: ${serverMap.guildId}`);
  lines.push(`Gerado em: ${formatDateTime(serverMap.generatedAt)}`);
  lines.push('');

  if (serverMap.categories.length === 0 && serverMap.uncategorizedChannels.length === 0) {
    lines.push('Nenhum canal encontrado no servidor.');
    return lines.join('\n');
  }

  for (const category of serverMap.categories) {
    lines.push(`CATEGORIA: ${category.name}`);
    lines.push(`CATEGORY_ID: ${category.id}`);
    lines.push('');

    if (category.channels.length === 0) {
      lines.push('_Nenhum canal nesta categoria._');
      lines.push('');
      continue;
    }

    for (const channel of category.channels) {
      lines.push(`CANAL: # ${channel.name}`);
      lines.push(`CHANNEL_ID: ${channel.id}`);
      lines.push(`TIPO: ${channel.type}`);
      lines.push(`CATEGORIA: ${channel.categoryName ?? 'sem categoria'}`);
      lines.push(`CATEGORY_ID: ${channel.categoryId ?? '—'}`);

      if (channel.accessAllowed.length > 0) {
        lines.push(`CARGOS COM ACESSO: ${channel.accessAllowed.join(', ')}`);
      } else {
        lines.push('CARGOS COM ACESSO: nenhum (explícito)');
      }

      if (channel.accessDenied.length > 0) {
        lines.push(`CARGOS NEGADOS: ${channel.accessDenied.join(', ')}`);
      } else {
        lines.push('CARGOS NEGADOS: nenhum (explícito)');
      }

      if (channel.administratorRoles.length > 0) {
        lines.push(`CARGOS ADMINISTRATIVOS: ${channel.administratorRoles.join(', ')}`);
      }

      lines.push(`ACESSO @everyone: ${channel.everyoneAccess}`);
      lines.push('');
    }
  }

  if (serverMap.uncategorizedChannels.length > 0) {
    lines.push('CANAIS SEM CATEGORIA');
    lines.push('==================');
    for (const channel of serverMap.uncategorizedChannels) {
      lines.push(`CANAL: # ${channel.name}`);
      lines.push(`CHANNEL_ID: ${channel.id}`);
      lines.push(`TIPO: ${channel.type}`);
      if (channel.accessAllowed.length > 0) {
        lines.push(`CARGOS COM ACESSO: ${channel.accessAllowed.join(', ')}`);
      } else {
        lines.push('CARGOS COM ACESSO: nenhum (explícito)');
      }
      if (channel.accessDenied.length > 0) {
        lines.push(`CARGOS NEGADOS: ${channel.accessDenied.join(', ')}`);
      } else {
        lines.push('CARGOS NEGADOS: nenhum (explícito)');
      }
      lines.push(`ACESSO @everyone: ${channel.everyoneAccess}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Divide o relatório em partes que respeitam o limite de caracteres do Discord
 * (padrão: 1.900 com margem de segurança abaixo dos 2.000).
 *
 * A divisão é feita por blocos lógicos (categorias com seus canais, canais
 * sem categoria e cabeçalho), evitando cortar informações no meio de um bloco.
 * Cada parte recebe numeração automática no formato "Parte X/Y".
 */
export function splitReportIntoParts(report: string, maxLength = DISCORD_MESSAGE_LIMIT): string[] {
  const blocks = splitReportIntoBlocks(report);

  // Divide blocos que ainda excedem o limite (ex.: linha muito longa)
  const splitBlocks: string[] = [];
  for (const block of blocks) {
    const split = splitBlockIfNeeded(block, maxLength);
    splitBlocks.push(...split);
  }

  const parts: string[] = [];
  let current = '';

  for (const block of splitBlocks) {
    const separator = current.length > 0 ? '\n' : '';
    const candidate = current + separator + block;

    if (candidate.length > maxLength && current.length > 0) {
      parts.push(current);
      current = block;
    } else {
      current = candidate;
    }
  }

  if (current.length > 0) {
    parts.push(current);
  }

  // Adiciona numeração "Parte X/Y" ao cabeçalho de cada parte
  const total = parts.length;
  if (total > 1) {
    return parts.map((part, index) => {
      const header = `Parte ${index + 1}/${total}\n\n`;
      return header + part;
    });
  }

  return parts.length > 0 ? parts : [report];
}

/**
 * Divide o relatório em blocos lógicos com base em marcadores de seção:
 * cabeçalho, categorias e canais sem categoria. Cada bloco é uma unidade
 * indivisível para fins de divisão.
 */
function splitReportIntoBlocks(report: string): string[] {
  const lines = report.split('\n');
  const blocks: string[] = [];
  let currentBlock: string[] = [];

  const flushBlock = () => {
    if (currentBlock.length > 0) {
      blocks.push(currentBlock.join('\n'));
      currentBlock = [];
    }
  };

  for (const line of lines) {
    // Detecta início de um novo bloco lógico
    const isBlockStart =
      line.startsWith('CATEGORIA:') ||
      line.startsWith('CANAIS SEM CATEGORIA') ||
      line === 'VELTRI BOT — SERVER MAPPER' ||
      line.startsWith('SERVIDOR:') ||
      line.startsWith('ID:') ||
      line.startsWith('Gerado em:');

    if (isBlockStart && currentBlock.length > 0) {
      flushBlock();
    }

    currentBlock.push(line);
  }

  flushBlock();
  return blocks.length > 0 ? blocks : [report];
}

/**
 * Divide um bloco em pedaços menores se ele exceder o limite de caracteres.
 * Tenta dividir por linha primeiro, e se uma linha individual exceder o
 * limite, divide essa linha em pedaços de tamanho seguro.
 */
function splitBlockIfNeeded(
  block: string,
  maxLength: number,
): string[] {
  if (block.length <= maxLength) return [block];

  const lines = block.split('\n');
  const parts: string[] = [];
  let current = '';

  for (const line of lines) {
    if (line.length > maxLength) {
      // Linha individual excede o limite: divide em pedaços seguros
      if (current.length > 0) {
        parts.push(current);
        current = '';
      }
      for (let i = 0; i < line.length; i += maxLength) {
        parts.push(line.slice(i, i + maxLength));
      }
      continue;
    }

    const separator = current.length > 0 ? '\n' : '';
    const candidate = current + separator + line;

    if (candidate.length > maxLength && current.length > 0) {
      parts.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }

  if (current.length > 0) {
    parts.push(current);
  }

  return parts.length > 0 ? parts : [block];
}

export class ServerMapperService {
  async generateMap(guild: Guild): Promise<ServerMap> {
    log.info('Iniciando mapeamento de servidor.', {
      guildId: guild.id,
      guildName: guild.name,
      channelCount: guild.channels.cache.size,
    });
    return buildServerMap(guild);
  }

  formatReport(serverMap: ServerMap): string {
    return formatServerMapReport(serverMap);
  }

  splitReport(report: string): string[] {
    return splitReportIntoParts(report);
  }
}