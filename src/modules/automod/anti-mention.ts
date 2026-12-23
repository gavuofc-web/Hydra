const USER_OR_ROLE_MENTION = /<@[!&]?\d+>/g;
const MASS_MENTION = /@(everyone|here)\b/gi;

export interface MentionCheck {
  count: number;
  massMention: boolean;
}

export function countMentions(content: string): number {
  const direct = content.match(USER_OR_ROLE_MENTION)?.length ?? 0;
  const mass = content.match(MASS_MENTION)?.length ?? 0;
  // @everyone/@here contam como 3 para refletir o alcance e ainda são tratados à parte.
  return direct + mass * 3;
}

export function detectMentionAbuse(content: string, limit: number): MentionCheck | null {
  const massMention = /@(everyone|here)\b/i.test(content);
  const count = countMentions(content);
  if (massMention || count > Math.max(0, limit)) {
    return { count, massMention };
  }
  return null;
}
