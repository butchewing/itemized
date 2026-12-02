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

// States the FTC exempted, in part, from the Funeral Rule under 16 CFR 453.9. Federal checks resting
// only on exempted provisions are not applicable there. Section numbers are the 1994 rule's, which kept
// 453.3 and 453.4 as the 1987 grant used them.
export const FEDERAL_EXEMPTIONS = {
  AZ: {
    name: 'Arizona',
    source: '52 FR 39376, October 21, 1987',
    keeps: /453\.3\([a-d]\)|453\.4/,
    isHere: (x: GplExtraction) => {
      const a = x.address ?? '';
      return /\b(AZ|Ariz\.?|Arizona)\b/.test(a) || /\b8[5-6]\d{3}(-\d{4})?\s*$/.test(a.trim());
    },
  },
} as const;
export type ExemptState = keyof typeof FEDERAL_EXEMPTIONS;
export const isExemptState = (s: string | null): s is ExemptState => !!s && Object.hasOwn(FEDERAL_EXEMPTIONS, s);

// Where the state came from: the uploader's choice wins over the list's address.
export type Jurisdiction = { state: string | null; source: 'upload' | 'address' | 'none' };
export function jurisdictionOf(x: GplExtraction, state: string | null | undefined): Jurisdiction {
  if (state) return { state, source: 'upload' };
  for (const [code, s] of [...Object.entries(STATE_RULESETS), ...Object.entries(FEDERAL_EXEMPTIONS)]) if (s.isHere(x)) return { state: code, source: 'address' };
  return { state: null, source: 'none' };
}
