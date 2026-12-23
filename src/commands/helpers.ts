import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';
import type { AppContext } from '../app-context.js';
import { ValidationError } from '../utils/errors.js';

export function requireGuild(interaction: ChatInputCommandInteraction): Guild {
  if (!interaction.guild) {
    throw new ValidationError('Comando apenas para servidores.', 'Este comando só pode ser usado em um servidor.');
  }
  return interaction.guild;
}

export async function requireAdminMember(
  interaction: ChatInputCommandInteraction,
  ctx: AppContext,
  guild: Guild,
): Promise<GuildMember> {
  const member = await guild.members.fetch(interaction.user.id);
  ctx.permissions.requireAdmin(member);
  return member;
}

export async function requireStaffMember(
  interaction: ChatInputCommandInteraction,
  ctx: AppContext,
  guild: Guild,
): Promise<GuildMember> {
  const member = await guild.members.fetch(interaction.user.id);
  ctx.permissions.requireStaff(member);
  return member;
}

export const EPHEMERAL_DEFER = { flags: MessageFlags.Ephemeral } as const;
