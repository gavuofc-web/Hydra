import {
  type ButtonInteraction,
  type Guild,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { AppContext } from '../app-context.js';
import { AUTOMOD_MODULES, V2_FLAGS, type AutomodModuleKey } from '../config/constants.js';
import { buildAutomodPanel, errorContainer, infoContainer } from '../components/v2/index.js';
import { replyV2 } from './helpers.js';
import { ValidationError } from '../utils/errors.js';
import { formatDateTime, truncate } from '../utils/format.js';
import type { AutomodViolationRecord } from '../modules/automod/automod-config.service.js';

function formatViolation(record: AutomodViolationRecord): string {
  return `#${record.id} • ${formatDateTime(record.created_at)} • **${record.rule}** (${record.severity}) → ${record.action} • <@${record.user_id}>${
    record.message_excerpt
      ? `\n> ${truncate(record.message_excerpt.replace(/\s+/g, ' '), 120)}`
      : ''
  }`;
}

export class AutomodInteractionHandler {
  constructor(private readonly ctx: AppContext) {}

  private async requireAdmin(guild: Guild | null, userId: string): Promise<void> {
    if (!guild) throw new ValidationError('Ação apenas em servidor.', 'Use este painel dentro de um servidor.');
    const member = await guild.members.fetch(userId);
    this.ctx.permissions.requireAdmin(member);
  }

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    const [, action = ''] = interaction.customId.split(':');
    const guild = interaction.guild;
    await this.requireAdmin(guild, interaction.user.id);
    if (!guild) return;

    if (action === 'logs') {
      const violations = this.ctx.automodConfigs.listViolations(guild.id, 10);
      if (violations.length === 0) {
        await replyV2(interaction, [
          infoContainer('Logs do Automod', 'Nenhuma violação registrada neste servidor ainda.', 0xdc2626),
        ]);
        return;
      }
      await replyV2(interaction, [
        infoContainer('Últimas violações do Automod', violations.map(formatViolation).join('\n\n'), 0xdc2626),
      ]);
      return;
    }

    if (action === 'toggle-enabled') {
      const current = this.ctx.automodConfigs.get(guild.id);
      this.ctx.automodConfigs.setEnabled(guild.id, current.enabled !== 1);
      this.ctx.logs.log({
        guildId: guild.id,
        category: 'automod',
        actorId: interaction.user.id,
        message: `Automod ${current.enabled === 1 ? 'desativado' : 'ativado'} pelo painel.`,
      });
      await interaction.update({
        components: [
          buildAutomodPanel(this.ctx.automodConfigs.get(guild.id), this.ctx.automodConfigs.getStats(guild.id)),
        ],
        flags: V2_FLAGS,
      });
      return;
    }

    if (action === 'refresh') {
      await interaction.update({
        components: [
          buildAutomodPanel(this.ctx.automodConfigs.get(guild.id), this.ctx.automodConfigs.getStats(guild.id)),
        ],
        flags: V2_FLAGS,
      });
      return;
    }

    await replyV2(interaction, [errorContainer('Ação do painel de Automod desconhecida.')]);
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    const [, action = ''] = interaction.customId.split(':');
    const guild = interaction.guild;
    await this.requireAdmin(guild, interaction.user.id);
    if (!guild) return;
    if (action !== 'toggle-module') {
      await replyV2(interaction, [errorContainer('Seleção do Automod desconhecida.')]);
      return;
    }

    const module = interaction.values[0] as AutomodModuleKey | undefined;
    if (!module || !AUTOMOD_MODULES.includes(module)) {
      await replyV2(interaction, [errorContainer('Módulo de Automod inválido.')]);
      return;
    }
    const current = this.ctx.automodConfigs.get(guild.id);
    const nextEnabled = current[module] !== 1;
    this.ctx.automodConfigs.setModule(guild.id, module, nextEnabled);
    this.ctx.logs.log({
      guildId: guild.id,
      category: 'automod',
      actorId: interaction.user.id,
      message: `Módulo ${module} ${nextEnabled ? 'ativado' : 'desativado'} pelo painel.`,
    });
    await interaction.update({
      components: [
        buildAutomodPanel(this.ctx.automodConfigs.get(guild.id), this.ctx.automodConfigs.getStats(guild.id)),
      ],
      flags: V2_FLAGS,
    });
  }
}
