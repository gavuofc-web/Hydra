import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { AppContext } from '../../app-context.js';
import type { CommandModule } from '../types.js';
import { V2_FLAGS } from '../../config/constants.js';
import { buildAutomodPanel, errorContainer, successContainer } from '../../components/v2/index.js';
import { replyV2 } from '../../interactions/helpers.js';
import { requireAdminMember, requireGuild } from '../helpers.js';

const data = new SlashCommandBuilder()
  .setName('painel-automod')
  .setDescription('Publica o painel de configuração do VELTRI AUTOMOD no canal (administradores).')
  .setDMPermission(false)
  .addChannelOption((option) =>
    option
      .setName('canal')
      .setDescription('Canal onde o painel será publicado (padrão: canal atual).')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
  );

export const automodPanelCommand: CommandModule = {
  data,
  async execute(interaction, ctx: AppContext) {
    const guild = requireGuild(interaction);
    await requireAdminMember(interaction, ctx, guild);

    const selected = interaction.options.getChannel('canal');
    const target = selected ? await guild.channels.fetch(selected.id).catch(() => null) : interaction.channel;
    if (!target || !target.isTextBased() || !target.isSendable()) {
      await replyV2(interaction, [
        errorContainer('Escolha um canal de texto onde eu possa enviar mensagens.'),
      ]);
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const config = ctx.automodConfigs.get(guild.id);
    const stats = ctx.automodConfigs.getStats(guild.id);
    const panel = buildAutomodPanel(config, stats);
    const message = await target.send({
      components: [panel],
      flags: V2_FLAGS,
      allowedMentions: { parse: [] },
    });
    ctx.logs.log({
      guildId: guild.id,
      category: 'automod',
      actorId: interaction.user.id,
      message: `Painel do Automod publicado em <#${target.id}> (mensagem ${message.id}).`,
    });
    await replyV2(interaction, [
      successContainer('Painel do Automod publicado', `O painel **VELTRI AUTOMOD** foi enviado em <#${target.id}>.`),
    ]);
  },
};

