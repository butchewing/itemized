import flRuleset from '../../prep/rules/fl-497@2026.1.json';
import type { ExtractedItem, GplExtraction } from '../extraction';
import { normalize } from './text';
import type { Evidence, Outcome } from './types';

// Florida checks (prep/rules/fl-497@2026.1.json): statute only, every one a review.
export type FloridaCheckId = (typeof flRuleset)['checks'][number]['id'];
export const FL_RULESET = flRuleset;

const NONE: Evidence = { quote: null, page: null };
const met = (reason: string, evidence: Evidence = NONE): Outcome => ({ result: 'met', reason, evidence });
const violation = (reason: string, evidence: Evidence = NONE): Outcome => ({ result: 'violation', reason, evidence });
const na = (reason: string): Outcome => ({ result: 'not_applicable', reason, evidence: NONE });
const itemEvidence = (i: ExtractedItem): Evidence => ({ quote: i.priceText ? `${i.label}: ${i.priceText}` : i.label, page: i.page, itemCategory: i.category });

// A Florida address: "FL" or "Florida" in the address line, or a Florida ZIP code (32004-34997) ending it.
export function isFlorida(x: GplExtraction): boolean {
  const a = x.address ?? '';
  return /\b(FL|Fla\.?|Florida)\b/.test(a) || /\b3[2-4]\d{3}(-\d{4})?\s*$/.test(a.trim());
}

const allText = (x: GplExtraction) =>
  normalize([x.caption, x.providerName, ...x.disclosures.map((d) => d.text), ...x.items.flatMap((i) => [i.label, i.priceText, i.includesText])].filter(Boolean).join(' \n '));

const CATEGORIES = { caskets: 'caskets', outer_burial_containers: 'outer burial containers' } as const;
const CHOOSE_ONLY = /\bchoose only (the )?items (you|the customer) desires?\b/;
const CHARGED_ONLY = /\bcharged (only )?for only (those|the) items (you |the customer )?selects?(ed)?\b|\b(only )?charged (only )?for (those|the) items (you |the customer )?(select|selected)\b/;
const OTHER_CHARGES = /\bthere may be other charges for other items (or|and) (other )?services\b/;
const PRENEED = /\bpre ?need\b|\bprearrang|\bpre arrang|\bpre planning (contract|agreement)/;
const PRENEED_FEE = /\b(processing|filing|archiv|administrative)\w*\b[^$]{0,80}(\$\s?\d|no charge|none\b|free\b)|\$\s?\d[^.]{0,80}\b(processing|filing|archiv|administrative)/;

export const FLORIDA_CHECKS: Record<FloridaCheckId, (x: GplExtraction) => Outcome> = {
  'FL-001': (x) => {
    const ranged = (Object.keys(CATEGORIES) as (keyof typeof CATEGORIES)[]).filter(
      (c) => x.items.some((i) => i.category === c && i.priceRange) && !x.items.some((i) => i.category === c && i.price !== null),
    );
    if (!ranged.length) return na('the list prices caskets and outer burial containers individually, or not at all');
    const first = x.items.find((i) => i.category === ranged[0] && i.priceRange)!;
    return violation(`${ranged.map((c) => CATEGORIES[c]).join(' and ')} are shown only as a price range, without naming the lowest- and highest-priced item`, itemEvidence(first));
  },
  'FL-002': (x) => {
    const t = allText(x);
    const missing = [
      !CHOOSE_ONLY.test(t) && 'that the customer may choose only the items desired',
      !CHARGED_ONLY.test(t) && 'that the customer will be charged only for the items selected',
      !OTHER_CHARGES.test(t) && 'that there may be other charges for other items or other services',
    ].filter(Boolean);
    if (!missing.length) return met('the list includes all three Florida statements');
    return violation(`the list does not say ${missing.join(', or ')}`);
  },
  'FL-003': (x) => {
    const t = allText(x);
    if (!PRENEED.test(t)) return na('the list does not mention preneed or prearranged contracts');
    if (PRENEED_FEE.test(t)) return met('the list shows a charge for processing preneed contracts');
    return violation('the list mentions preneed contracts but shows no charge for processing, filing and archiving them');
  },
};

export type FloridaOutcome = { check: (typeof flRuleset)['checks'][number]; outcome: Outcome };
export const runFloridaChecks = (x: GplExtraction): FloridaOutcome[] =>
  FL_RULESET.checks.map((check) => ({ check, outcome: FLORIDA_CHECKS[check.id as FloridaCheckId](x) }));
