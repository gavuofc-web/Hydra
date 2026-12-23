import type { AutomodModuleKey } from '../../config/constants.js';

export type DeterministicRule = Extract<
  AutomodModuleKey,
  'anti_spam' | 'anti_flood' | 'anti_link' | 'anti_invite' | 'anti_mention'
>;

export type StoredAutomodRule = DeterministicRule | 'anti_raid' | 'analise_ia';

export type ViolationSeverity = 'low' | 'medium' | 'high';

export interface RuleViolation {
  rule: DeterministicRule;
  severity: ViolationSeverity;
  reason: string;
}
