import {
  ActionRowBuilder,
  ContainerBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { MessageFlags } from 'discord.js';
import { COLORS, V2_EPHEMERAL_FLAGS, V2_FLAGS } from '../../config/constants.js';
import { truncate } from '../../utils/format.js';

export function text(content: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(truncate(content, 3_900));
}

export function separator(divider = true): SeparatorBuilder {
  return new SeparatorBuilder().setDivider(divider).setSpacing(1);
}

export function actionRow(
  ...components: MessageActionRowComponentBuilder[]
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components);
}

export function v2Container(accentColor: number, ...lines: string[]): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(accentColor);
  lines.forEach((line, index) => {
    if (index > 0) container.addSeparatorComponents(separator());
    container.addTextDisplayComponents(text(line));
  });
  return container;
}

export function infoContainer(title: string, body: string, accentColor: number = COLORS.neutral): ContainerBuilder {
  return v2Container(accentColor, `### ${title}`, body);
}

export function errorContainer(message: string): ContainerBuilder {
  return v2Container(COLORS.danger, '### ⛔ Não foi possível concluir', message);
}

export function successContainer(title: string, message: string): ContainerBuilder {
  return v2Container(COLORS.success, `### ✅ ${title}`, message);
}

export function flagsFor(ephemeral: boolean): MessageFlags {
  return ephemeral ? V2_EPHEMERAL_FLAGS : V2_FLAGS;
}

export function progressBar(current: number, total: number, size = 12): string {
  const safeTotal = Math.max(total, 1);
  const filled = Math.max(0, Math.min(size, Math.round((current / safeTotal) * size)));
  return `${'█'.repeat(filled)}${'░'.repeat(size - filled)}`;
}
