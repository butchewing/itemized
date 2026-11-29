import ohRuleset from '../../prep/rules/oh-4717@2026.1.json';
import type { GplExtraction } from '../extraction';
import type { Matches } from './conditions';
import type { Evidence, Outcome } from './types';

// Ohio checks (prep/rules/oh-4717@2026.1.json). Ohio adopts the FTC Funeral Rule (OAC 4717-8-01(D)), so
// the federal checks carry its price-list requirements; this adds where Ohio law changes a reading.
export type OhioCheckId = (typeof ohRuleset)['checks'][number]['id'];
export const OH_RULESET = ohRuleset;

// An Ohio address: "OH" or "Ohio" in the address line, or an Ohio ZIP code (43001-45999) ending it.
export function isOhio(x: GplExtraction): boolean {
  const a = x.address ?? '';
  return /\b(OH|Ohio)\b/.test(a) || /\b4[3-5]\d{3}(-\d{4})?\s*$/.test(a.trim());
}

const NONE: Evidence = { quote: null, page: null };
const OHIO_CHECKS: Record<OhioCheckId, (matches: Matches) => Outcome> = {
  'OH-001': (matches) => {
    const m = matches['D-embalming'];
    if (m.status === 'absent') return { result: 'not_applicable', reason: 'no embalming statement (the federal check reports it)', evidence: NONE };
    return m.optional['Except in certain special cases,']
      ? { result: 'met', reason: 'the embalming statement keeps "Except in certain special cases"', evidence: m.evidence }
      : { result: 'violation', reason: 'the embalming statement leaves out "Except in certain special cases"; Ohio requires embalming or refrigeration after 48 hours (Ohio Rev. Code §4717.13(A)(10))', evidence: m.evidence };
  },
};

export type OhioOutcome = { check: (typeof ohRuleset)['checks'][number]; outcome: Outcome };
export const runOhioChecks = (matches: Matches): OhioOutcome[] =>
  OH_RULESET.checks.map((check) => ({ check, outcome: OHIO_CHECKS[check.id as OhioCheckId](matches) }));
