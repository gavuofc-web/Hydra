import { type ButtonInteraction, type Guild } from 'discord.js';
import type { AppContext } from '../app-context.js';
import { V2_FLAGS } from '../config/constants.js';
import { buildAiStatusPanel, errorContainer } from '../components/v2/index.js';
import { replyV2 } from './helpers.js';
import { ValidationError } from '../utils/errors.js';

export class AiInteractionHandler {
  constructor(private readonly ctx: AppContext) {}

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    const [, action = ''] = interaction.customId.split(':');
    const guild: Guild | null = interaction.guild;
    if (!guild) throw new ValidationError('Ação apenas em servidor.', 'Use este painel dentro de um servidor.');
    const member = await guild.members.fetch(interaction.user.id);
    this.ctx.permissions.requireAdmin(member);

    if (action !== 'refresh') {
      await replyV2(interaction, [errorContainer('Ação do painel de IA desconhecida.')]);
      return;
    }

    await interaction.update({
      components: [buildAiStatusPanel(this.ctx.ai.getStatus())],
      flags: V2_FLAGS,
    });
  }
}
