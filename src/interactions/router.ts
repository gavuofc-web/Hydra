import type {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  Interaction,
} from 'discord.js';
import type { AppContext } from '../app-context.js';
import { errorContainer } from '../components/v2/index.js';
import { logger } from '../utils/logger.js';
import { replyError, replyV2 } from './helpers.js';
import { AutomodInteractionHandler } from './automod.handler.js';
import { AiInteractionHandler } from './ai.handler.js';
import type { CommandModule } from '../commands/types.js';

const log = logger.child('router');

export class InteractionRouter {
  private readonly automod: AutomodInteractionHandler;
  private readonly ai: AiInteractionHandler;
  private readonly commands: Map<string, CommandModule>;

  constructor(
    private readonly ctx: AppContext,
    commands: readonly CommandModule[],
  ) {
    this.automod = new AutomodInteractionHandler(ctx);
    this.ai = new AiInteractionHandler(ctx);
    this.commands = new Map(commands.map((command) => [command.data.name, command]));
  }

  async handle(interaction: Interaction): Promise<void> {
    try {
      if (interaction.isAutocomplete()) {
        await this.handleAutocomplete(interaction);
        return;
      }
      if (interaction.isChatInputCommand()) {
        const command = this.commands.get(interaction.commandName);
        if (!command) {
          await replyV2(interaction, [errorContainer('Comando não reconhecido.')]);
          return;
        }
        await command.execute(interaction, this.ctx);
        return;
      }
      if (interaction.isButton()) {
        await this.routeComponent(interaction.customId, interaction);
        return;
      }
      if (interaction.isStringSelectMenu()) {
        await this.routeComponent(interaction.customId, interaction);
        return;
      }
      if (interaction.isModalSubmit()) {
        await replyV2(interaction, [errorContainer('Formulário não reconhecido.')]);
        return;
      }
    } catch (error) {
      if (interaction.isRepliable()) {
        await replyError(interaction, error);
      } else {
        log.error('Erro em interação não respondível.', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private async routeComponent(
    customId: string,
    interaction: Extract<Interaction, { isButton(): boolean } | { isStringSelectMenu(): boolean }>,
  ): Promise<void> {
    const prefix = customId.split(':')[0];
    if (prefix === 'automod') {
      if (interaction.isButton()) await this.automod.handleButton(interaction);
      else if (interaction.isStringSelectMenu()) await this.automod.handleSelect(interaction);
      return;
    }
    if (prefix === 'ai') {
      if (interaction.isButton()) await this.ai.handleButton(interaction);
      else if (interaction.isStringSelectMenu()) await replyV2(interaction, [errorContainer('Seleção de IA desconhecida.')]);
      return;
    }
    if (interaction.isButton()) await replyV2(interaction, [errorContainer('Botão não reconhecido.')]);
    else if (interaction.isStringSelectMenu()) await replyV2(interaction, [errorContainer('Seleção não reconhecida.')]);
  }

  private async handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const command = this.commands.get(interaction.commandName);
    if (!command?.autocomplete) {
      await interaction.respond([]);
      return;
    }
    try {
      await command.autocomplete(interaction, this.ctx);
    } catch (error) {
      log.warn('Falha ao responder autocomplete.', {
        command: interaction.commandName,
        error: error instanceof Error ? error.message : String(error),
      });
      if (!interaction.responded) await interaction.respond([]).catch(() => undefined);
    }
  }
}

export type { ChatInputCommandInteraction };
