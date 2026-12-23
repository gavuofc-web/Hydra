import type { CommandModule } from './types.js';
import { automodCommand } from './automod/automod.command.js';
import { automodPanelCommand } from './automod/panel.command.js';
import { aiCommand } from './ai/ai.command.js';

export const commands: readonly CommandModule[] = [
  automodCommand,
  automodPanelCommand,
  aiCommand,
];

export function commandDefinitions() {
  return commands.map((command) => command.data.toJSON());
}
