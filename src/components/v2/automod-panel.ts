import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from 'discord.js';
import {
  AUTOMOD_LIMIT_DEFINITIONS,
  AUTOMOD_MODULE_DEFINITIONS,
  AUTOMOD_MODULES,
  BRAND,
  COLORS,
} from '../../config/constants.js';
import type { AutomodConfigRow, AutomodStats } from '../../modules/automod/automod-config.service.js';
import { truncate } from '../../utils/format.js';
import { actionRow, separator, text } from './shared.js';

export function buildAutomodPanel(config: AutomodConfigRow, stats?: AutomodStats): ContainerBuilder {
  const moduleLines = AUTOMOD_MODULES.map((module) => {
    const definition = AUTOMOD_MODULE_DEFINITIONS[module];
    const enabled = config[module] === 1;
    return `${definition.emoji} **${definition.label}** — ${enabled ? '🟢 ativo' : '⚪ desativado'}\n${definition.description}`;
  }).join('\n');

  const limitLines = AUTOMOD_LIMIT_DEFINITIONS.map(
    (definition) => `• **${definition.label}:** \`${config[definition.key]}\` ${definition.unit}`,
  ).join('\n');

  const statsLine = stats
    ? `**Violações:** ${stats.total} no total • ${stats.last24h} nas últimas 24h • ${stats.today} hoje`
    : '**Violações:** ainda não consultadas';

  const container = new ContainerBuilder()
    .setAccentColor(config.enabled === 1 ? COLORS.automod : COLORS.neutral)
    .addTextDisplayComponents(
      text(
        [
          `# 🛡️ ${BRAND.automod}`,
          `**Status geral:** ${config.enabled === 1 ? '🟢 ATIVO' : '⚪ DESATIVADO'}`,
          statsLine,
          `**Canal de logs:** ${config.log_channel_id ? `<#${config.log_channel_id}>` : 'não configurado'}`,
        ].join('\n'),
      ),
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`**Módulos**\n${moduleLines}`))
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(text(`**Limites atuais**\n${limitLines}`, ))
    .addSeparatorComponents(separator())
    .addActionRowComponents(
      actionRow(
        new StringSelectMenuBuilder()
          .setCustomId('automod:toggle-module')
          .setPlaceholder('Ativar ou desativar um módulo')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            AUTOMOD_MODULES.map((module) => {
              const definition = AUTOMOD_MODULE_DEFINITIONS[module];
              const enabled = config[module] === 1;
              return new StringSelectMenuOptionBuilder()
                .setLabel(truncate(`${enabled ? 'Desativar' : 'Ativar'} ${definition.label}`, 100))
                .setValue(module)
                .setDescription(truncate(definition.description, 100));
            }),
          ),
      ),
    )
    .addActionRowComponents(
      actionRow(
        new ButtonBuilder()
          .setCustomId('automod:toggle-enabled')
          .setLabel(config.enabled === 1 ? 'Desativar Automod' : 'Ativar Automod')
          .setEmoji(config.enabled === 1 ? '⏸️' : '▶️')
          .setStyle(config.enabled === 1 ? ButtonStyle.Danger : ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('automod:logs')
          .setLabel('Logs recentes')
          .setEmoji('📜')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('automod:refresh')
          .setLabel('Atualizar')
          .setEmoji('🔄')
          .setStyle(ButtonStyle.Secondary),
      ),
    )
    .addTextDisplayComponents(
      text(
        '_A análise por IA apenas gera alertas para revisão humana e nunca aplica punições. As regras determinísticas funcionam sem IA._',
      ),
    );

  return container;
}
