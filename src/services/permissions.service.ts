import { PermissionFlagsBits, type GuildMember } from 'discord.js';
import { PermissionDeniedError } from '../utils/errors.js';

export class PermissionsService {
  constructor(
    private readonly adminRoleIds: readonly string[],
    private readonly staffRoleIds: readonly string[],
  ) {}

  isAdmin(member: GuildMember): boolean {
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
    if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
    return this.hasAnyRole(member, this.adminRoleIds);
  }

  isStaff(member: GuildMember): boolean {
    if (this.isAdmin(member)) return true;
    return this.hasAnyRole(member, this.staffRoleIds);
  }

  requireAdmin(member: GuildMember): void {
    if (!this.isAdmin(member)) {
      throw new PermissionDeniedError(
        'Ação restrita a administradores (Administrador, Gerenciar Servidor ou cargo em ADMIN_ROLE_IDS).',
      );
    }
  }

  requireStaff(member: GuildMember): void {
    if (!this.isStaff(member)) {
      throw new PermissionDeniedError(
        'Ação restrita à equipe de vendas (cargo em STAFF_ROLE_IDS ou administrador).',
      );
    }
  }

  private hasAnyRole(member: GuildMember, roleIds: readonly string[]): boolean {
    if (roleIds.length === 0) return false;
    return member.roles.cache.some((role) => roleIds.includes(role.id));
  }
}
