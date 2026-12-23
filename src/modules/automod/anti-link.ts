const INVITE_PATTERN =
  /(?<![a-z0-9-])(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|me)\/|discord(?:app)?\.com\/invite\/)[A-Za-z0-9-]+/i;

const LINK_PATTERN = /(?<![a-z0-9@])(?:https?:\/\/|www\.)[^\s<>]+/i;

export function detectInvite(content: string): boolean {
  return INVITE_PATTERN.test(content);
}

export function detectLink(content: string): boolean {
  return LINK_PATTERN.test(content);
}
