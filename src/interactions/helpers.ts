import {
  ContainerBuilder,
  TextDisplayBuilder,
  type InteractionEditReplyOptions,
  type InteractionReplyOptions,
  type RepliableInteraction,
} from 'discord.js';
import { V2_EPHEMERAL_FLAGS, V2_FLAGS } from '../config/constants.js';
import { AppError, getErrorMessage, getUserMessage } from '../utils/errors.js';
import { redactText, logger } from '../utils/logger.js';

const log = logger.child('interactions');

function v2Payload(containers: ContainerBuilder[], ephemeral: boolean): InteractionReplyOptions {
  return {
    components: containers,
    flags: ephemeral ? V2_EPHEMERAL_FLAGS : V2_FLAGS,
    allowedMentions: { parse: [] },
  };
}

/** Responde (ou edita uma resposta adiada) com um painel Components V2. */
export async function replyV2(
  interaction: RepliableInteraction,
  containers: ContainerBuilder[],
  options: { ephemeral?: boolean } = {},
): Promise<unknown> {
  const ephemeral = options.ephemeral ?? true;
  const payload = v2Payload(containers, ephemeral);

  if (interaction.deferred && !interaction.replied) {
    // A efemeridade já foi definida no deferReply; a edição só precisa do flag V2.
    return interaction.editReply({
      components: containers,
      flags: V2_FLAGS,
      allowedMentions: { parse: [] },
    } as InteractionEditReplyOptions);
  }
  if (interaction.replied) {
    return interaction.followUp(payload as InteractionReplyOptions);
  }
  return interaction.reply(payload as InteractionReplyOptions);
}

export async function replyError(interaction: RepliableInteraction, error: unknown): Promise<void> {
  const userMessage = error instanceof AppError ? error.userMessage : getUserMessage(error);
  const detail = error instanceof AppError ? error.message : getErrorMessage(error);
  log.warn('Interação finalizada com erro.', {
    interactionId: interaction.id,
    userId: interaction.user.id,
    guildId: interaction.guildId,
    error: redactText(detail),
  });

  const container = new ContainerBuilder()
    .setAccentColor(0xdc2626)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ⛔ Não foi possível concluir\n${userMessage}`),
    );

  try {
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply({ components: [container], flags: V2_FLAGS } as InteractionEditReplyOptions);
    } else if (interaction.replied) {
      await interaction.followUp(v2Payload([container], true) as InteractionReplyOptions);
    } else {
      await interaction.reply(v2Payload([container], true) as InteractionReplyOptions);
    }
  } catch (replyFailure) {
    log.error('Falha ao responder erro de interação.', {
      error: getErrorMessage(replyFailure),
      originalError: getErrorMessage(error),
    });
  }
}
