import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { AppContext } from '../../app-context.js';
import type { CommandModule } from '../types.js';
import {
  AUTOMOD_LIMIT_DEFINITIONS,
  AUTOMOD_MODULES,
  AUTOMOD_MODULE_DEFINITIONS,
  type AutomodLimitKey,
  type AutomodModuleKey,
} from '../../config/constants.js';
import { buildAutomodPanel, infoContainer, successContainer } from '../../components/v2/index.js';
import { replyV2 } from '../../interactions/helpers.js';
import { ValidationError } from '../../utils/errors.js';
import { formatDateTime, truncate } from '../../utils/format.js';
import type { AutomodViolationRecord } from '../../modules/automod/automod-config.service.js';
import { requireAdminMember, requireGuild } from '../helpers.js';

const data = new SlashCommandBuilder()
  .setName('automod')
  .setDescription('Consulta e configura o VELTRI AUTOMOD (administradores).')
  .setDMPermission(false)
  .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Mostra o status e os limites do Automod.'))
  .addSubcommand((subcommand) =>
    subcommand
      .setName('logs')
      .setDescription('Mostra as violações recentes registradas pelo Automod.')
      .addIntegerOption((option) =>
        option.setName('limite').setDescription('Quantidade de registros (1–25)').setMinValue(1).setMaxValue(25),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('configurar')
      .setDescription('Ativa ou desativa um módulo específico do Automod.')
      .addStringOption((option) =>
        option
          .setName('modulo')
          .setDescription('Módulo do Automod')
          .setRequired(true)
          .addChoices(
            ...AUTOMOD_MODULES.map((module) => ({
              name: `${AUTOMOD_MODULE_DEFINITIONS[module].label}`,
              value: module,
            })),
          ),
      )
      .addBooleanOption((option) =>
        option.setName('ativo').setDescription('Ativar (true) ou desativar (false) o módulo').setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('limite')
      .setDescription('Altera um limite numérico de detecção do Automod.')
      .addStringOption((option) =>
        option
          .setName('chave')
          .setDescription('Limite que será alterado')
          .setRequired(true)
          .addChoices(
            ...AUTOMOD_LIMIT_DEFINITIONS.map((definition) => ({
              name: definition.label,
              value: definition.key,
            })),
          ),
      )
      .addIntegerOption((option) =>
        option.setName('valor').setDescription('Novo valor inteiro').setRequired(true).setMinValue(0).setMaxValue(10000),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('canal')
      .setDescription('Define ou remove o canal onde os logs do Automod serão enviados.')
      .addChannelOption((option) =>
        option
          .setName('canal')
          .setDescription('Canal de logs (omita para remover)')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
  );

function formatViolation(record: AutomodViolationRecord): string {
  return `#${record.id} • ${formatDateTime(record.created_at)} • **${record.rule}** (${record.severity}) → ${record.action} • <@${record.user_id}>${
    record.message_excerpt ? `\n> ${truncate(record.message_excerpt.replace(/\s+/g, ' '), 140)}` : ''
  }`;
}

export const automodCommand: CommandModule = {
  data,
  async execute(interaction, ctx: AppContext) {
    const guild = requireGuild(interaction);
    await requireAdminMember(interaction, ctx, guild);
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'status') {
      const config = ctx.automodConfigs.get(guild.id);
      const stats = ctx.automodConfigs.getStats(guild.id);
      await replyV2(interaction, [buildAutomodPanel(config, stats)]);
      return;
    }

    if (subcommand === 'logs') {
      const limit = interaction.options.getInteger('limite') ?? 10;
      const violations = ctx.automodConfigs.listViolations(guild.id, limit);
      const raidLine = ctx.automod.isRaidActive(guild.id) ? '🚨 **Modo raid ativo neste momento.**' : '';
      if (violations.length === 0) {
        await replyV2(interaction, [
          infoContainer('Logs do Automod', `Nenhuma violação registrada nos últimos registros.${raidLine ? `\n${raidLine}` : ''}`),
        ]);
        return;
      }
      await replyV2(interaction, [
        infoContainer(
          `Logs do Automod (${violations.length})`,
          `${raidLine ? `${raidLine}\n\n` : ''}${violations.map(formatViolation).join('\n\n')}`,
        ),
      ]);
      return;
    }

    if (subcommand === 'configurar') {
      const module = interaction.options.getString('modulo', true) as AutomodModuleKey;
      const enabled = interaction.options.getBoolean('ativo', true);
      if (!AUTOMOD_MODULES.includes(module)) {
        throw new ValidationError('Módulo inválido.', 'Módulo de Automod desconhecido.');
      }
      const config = ctx.automodConfigs.setModule(guild.id, module, enabled);
      ctx.logs.log({
        guildId: guild.id,
        category: 'automod',
        actorId: interaction.user.id,
        message: `Módulo ${module} ${enabled ? 'ativado' : 'desativado'} via comando.`,
      });
      await replyV2(interaction, [buildAutomodPanel(config, ctx.automodConfigs.getStats(guild.id))]);
      return;
    }

    if (subcommand === 'limite') {
      const key = interaction.options.getString('chave', true) as AutomodLimitKey;
      const value = interaction.options.getInteger('valor', true);
      const definition = AUTOMOD_LIMIT_DEFINITIONS.find((item) => item.key === key);
      if (!definition) throw new ValidationError('Limite inválido.', 'Limite de Automod desconhecido.');
      const config = ctx.automodConfigs.updateLimit(guild.id, key, value);
      ctx.logs.log({
        guildId: guild.id,
        category: 'automod',
        actorId: interaction.user.id,
        message: `Limite ${key} alterado para ${value} via comando.`,
        metadata: { key, value },
      });
      await replyV2(interaction, [
        successContainer(
          'Limite atualizado',
          `**${definition.label}:** \`${config[key]}\` ${definition.unit}.\nIntervalo permitido: ${definition.min}–${definition.max}.`,
        ),
      ]);
      return;
    }

    if (subcommand === 'canal') {
      const selected = interaction.options.getChannel('canal');
      const channel = selected ? await guild.channels.fetch(selected.id).catch(() => null) : null;
      if (channel && (!channel.isTextBased() || !channel.isSendable())) {
        await replyV2(interaction, [infoContainer('Canal inválido', 'Escolha um canal de texto onde eu possa enviar mensagens.')]);
        return;
      }
      ctx.automodConfigs.setLogChannel(guild.id, channel?.id ?? null);
      ctx.logs.log({
        guildId: guild.id,
        category: 'automod',
        actorId: interaction.user.id,
        message: channel ? `Canal de logs do Automod definido para <#${channel.id}>.` : 'Canal de logs do Automod removido.',
        metadata: { channelId: channel?.id ?? null },
      });
      await replyV2(interaction, [
        successContainer(
          channel ? 'Canal de logs definido' : 'Canal de logs removido',
          channel
            ? `Os logs de moderação e sistema do servidor serão enviados para <#${channel.id}>.`
            : 'Nenhum canal de logs está configurado no momento.',
        ),
      ]);
      return;
    }

    throw new ValidationError('Subcomando inválido.', 'Subcomando do Automod não reconhecido.');
  },
};
