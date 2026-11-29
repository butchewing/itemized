import type { GplExtraction } from '../extraction';
import { FL_RULESET, isFlorida } from './florida';
import { isOhio, OH_RULESET } from './ohio';
import { isTexas, TX_RULESET } from './texas';

// States with their own price-list checks. Anything else gets the federal checks only.
export const STATE_RULESETS = {
  TX: { name: 'Texas', ruleset: TX_RULESET, isHere: isTexas },
  FL: { name: 'Florida', ruleset: FL_RULESET, isHere: isFlorida },
  OH: { name: 'Ohio', ruleset: OH_RULESET, isHere: isOhio },
} as const;
export type CheckedState = keyof typeof STATE_RULESETS;
export const isCheckedState = (s: string | null): s is CheckedState => !!s && Object.hasOwn(STATE_RULESETS, s);

// Where the state came from: the uploader's choice wins over the list's address.
export type Jurisdiction = { state: string | null; source: 'upload' | 'address' | 'none' };
export function jurisdictionOf(x: GplExtraction, state: string | null | undefined): Jurisdiction {
  if (state) return { state, source: 'upload' };
  for (const [code, s] of Object.entries(STATE_RULESETS)) if (s.isHere(x)) return { state: code, source: 'address' };
  return { state: null, source: 'none' };
}
