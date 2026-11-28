import txRuleset from '../../prep/rules/tx-651@2026.2.json';
import type { ExtractedItem, GplExtraction } from '../extraction';
import { isPriced, priceTextIsMissing, type Matches } from './conditions';
import { align, normalize, type Corpus } from './text';
import type { Evidence, Outcome } from './types';

// Texas checks (prep/rules/tx-651@2026.2.json): only what Texas adds to the federal checks.
// Sources and decisions: prep/rules/tx-tfsc-sources.md.
export type TexasRuleset = typeof txRuleset;
export type TexasCheck = TexasRuleset['checks'][number];
export type TexasCheckId = TexasCheck['id'];
export const TX_RULESET = txRuleset;

type Ctx = { x: GplExtraction; corpus: Corpus; matches: Matches; thresholds: { match: number; altered: number } };

const NONE: Evidence = { quote: null, page: null };
const met = (reason: string, evidence: Evidence = NONE): Outcome => ({ result: 'met', reason, evidence });
const violation = (reason: string, evidence: Evidence, seen = false): Outcome => ({ result: 'violation', reason, evidence, ...(seen && { seen: true as const }) });
const uncertain = (reason: string, evidence: Evidence = NONE): Outcome => ({ result: 'uncertain', reason, evidence });
const na = (reason: string): Outcome => ({ result: 'not_applicable', reason, evidence: NONE });
const itemEvidence = (i: ExtractedItem): Evidence => ({ quote: i.priceText ? `${i.label}: ${i.priceText}` : i.label, page: i.page, itemCategory: i.category });

// A Texas address: "TX" or "Texas" in the address line, or a Texas ZIP code (75000-79999, 885xx) ending it.
export function isTexas(x: GplExtraction): boolean {
  const a = x.address ?? '';
  return /\b(TX|Tex\.?|Texas)\b/.test(a) || /\b(7[5-9]\d{3}|885\d{2})(-\d{4})?\s*$/.test(a.trim());
}

// Every piece of the list's own words the extraction keeps: notices, item labels and descriptions,
// caption and provider name.
const allText = (x: GplExtraction) =>
  normalize([x.caption, x.providerName, ...x.disclosures.map((d) => d.text), ...x.items.flatMap((i) => [i.label, i.includesText])].filter(Boolean).join(' \n '));

// An item for filing or processing a life insurance claim on the family's behalf.
const INSURANCE_ITEM = /\binsurance\b/i;
const CLAIM_SERVICE = /\b(claim|claims|filing|file|process|processing|assignment)\b/i;
const insuranceItems = (x: GplExtraction) => x.items.filter((i) => INSURANCE_ITEM.test(i.label) && CLAIM_SERVICE.test(i.label));
const NO_CHARGE = /\b(no charge|free|included|n\/c|complimentary|\$\s*0(\.00)?)\b/i;

// The list says the provider runs its own crematory (not a third-party crematory fee): in words, by its
// crematory license number ("TFSC Crematory #NNNN"), or by its retort room. Text is normalized first.
const OWN_CREMATORY =
  /\b(our|on site|onsite|own|in house|private) (crematory|crematorium)\b|\b(crematory|crematorium) (is )?(owned|operated|located) (by|on|at)\b|\blicensed crematory\b|\b(tfsc )?(crematory|crematorium)( license)?( no| number)? \d{3,}\b|\b(our|the) [a-z ]{0,30}\bretort (room|chamber)\b/;

// 22 TAC §203.46(b)(2)(B)(i): steel by gauge or stainless; wood by type; bronze or copper by weight; or
// another named material. Plain "wood" or "soft-wood" does not name a type, nor does "oak-stained".
// Text is normalized first (lowercase, punctuation to spaces).
const WOOD = 'oak|cherry|maple|mahogany|walnut|pecan|poplar|pine|cedar|birch|ash|hickory|cypress|elm|alder|aspen|cottonwood|beech|willow|bamboo|teak|redwood|hardwood';
const CASKET_MATERIAL = new RegExp(
  `\\b(stainless|\\d{2} ?ga(uge)?\\b|(${WOOD})\\b(?! stain)|(bronze|copper)\\b[^,;]*\\b\\d+ ?oz|\\d+ ?oz\\.? (solid )?(bronze|copper)|cardboard|corrugated|fiberboard|fiberglass|wicker|seagrass|banana leaf|cloth over particle ?board|particle ?board)`,
);
// (b)(2)(B)(iii): the material lining the interior.
const LINING = /\b(crepe|velvet|satin|twill|silk|linen|cotton|rayon|polyester|muslin)\b[^,;]{0,20}\b(interior|lining|lined)\b|\b(interior|lining|lined)\b[^,;]{0,20}\b(crepe|velvet|satin|twill|silk|linen|cotton|rayon|polyester|muslin)\b/;
// (b)(3)(A)(i): concrete by type of construction; steel by gauge, stainless or galvanized; wood; bronze or
// copper by weight or gauge; or another named material.
const CONTAINER_MATERIAL = /\b(concrete[^,;]{0,30}\b(liner|box|vault)|(liner|box|vault)[^,;]{0,30}\bconcrete|stainless|galvanized|\d{2} ?ga(uge)?\b|wood|(bronze|copper)\b[^,;]*\b(\d+ ?oz|\d{2} ?ga)|polypropylene|plastic|fiberglass|polymer)/;
const LICENSE = /\blic(ense)?( (no|number))? [a-z0-9]*\d[a-z0-9]*/;

// A selection notice ends "...describing the [funeral] goods and services you selected"; the crematory
// version (Occupations Code §651.4055(c)) drops "funeral" and the basic-services sentence.
function selectionNotices(c: Corpus) {
  const found: { crematoryForm: boolean; evidence: Evidence }[] = [];
  for (const b of c.blocks) {
    if (!b.norm.includes('you may choose only the items you desire')) continue;
    const tail = /describing the (funeral )?goods and services you selected/.exec(b.norm);
    const basic = /will include a charge for our basic services/.test(b.norm);
    found.push({ crematoryForm: !!tail && !tail[1] && !basic, evidence: { quote: b.orig, page: b.page } });
  }
  return found;
}


export const TEXAS_CHECKS: Record<TexasCheckId, (ctx: Ctx) => Outcome> = {
  'TX-001': ({ x }) => {
    const items = insuranceItems(x);
    if (!items.length) return na('the list does not offer filing life insurance claims');
    for (const i of items) {
      if (isPriced(i) || NO_CHARGE.test(`${i.priceText ?? ''} ${i.includesText ?? ''}`)) continue;
      // No price text at all may mean no charge (the fee is required only "if the funeral home charges");
      // a printed blank or "call for price" is a price left out.
      if (i.priceText === null) return uncertain('insurance claim filing is listed with no price and no word on whether it is free', itemEvidence(i));
      if (priceTextIsMissing(i.priceText)) return violation('insurance claim filing is listed with no price', itemEvidence(i), true);
      return uncertain('insurance claim filing is listed but its price could not be read', itemEvidence(i));
    }
    return met('insurance claim filing shows a price or says there is no charge', itemEvidence(items[0]!));
  },

  'TX-002': ({ matches }) => {
    const m = matches['D-selection'];
    // Only a notice the federal check accepts: a missing or reworded one is already reported there.
    if (m.status !== 'present') return na('the federal check reports the selection notice');
    const sentence = Object.values(m.conditional)[0] ?? 'absent';
    const overhead = Object.entries(m.optional).some(([k, v]) => /overhead/.test(k) && v);
    if (sentence === 'present' && overhead) return met('the notice includes the sentence about basic services and overhead', m.evidence);
    const missing = sentence === 'present' ? 'says "basic services" without "and overhead"' : 'leaves out the sentence about a charge for basic services and overhead';
    return violation(`the notice ${missing}; Texas law (Occupations Code §651.405(b)) prints that sentence, while the Funeral Service Commission's rule (22 TAC §203.49) lets it be shortened or omitted`, m.evidence);
  },

  'TX-003': ({ x, corpus }) => {
    if (!OWN_CREMATORY.test(allText(x)) && !/\b(crematory|crematorium)\b/i.test(x.providerName ?? '')) {
      return na('the list does not say the provider operates a crematory');
    }
    const notices = selectionNotices(corpus);
    const crematory = notices.find((n) => n.crematoryForm);
    if (crematory) return met('the crematory notice is on the list', crematory.evidence);
    return violation('the list says the provider operates a crematory, but the crematory notice (without the basic-services sentence) is not on it', notices[0]?.evidence ?? NONE);
  },

  'TX-005': ({ x }) => {
    const caskets = x.items.filter((i) => i.category === 'caskets' && i.price !== null);
    const containers = x.items.filter((i) => i.category === 'outer_burial_containers' && i.price !== null);
    if (!caskets.length && !containers.length) return na('the list gives casket and outer burial container prices as ranges, or not at all');
    const text = (i: ExtractedItem) => normalize(`${i.label} ${i.includesText ?? ''}`);
    const gaps: { i: ExtractedItem; missing: string }[] = [];
    for (const i of caskets) {
      const t = text(i);
      const missing = [!CASKET_MATERIAL.test(t) && 'main material', !LINING.test(t) && 'interior lining'].filter(Boolean).join(' and ');
      if (missing) gaps.push({ i, missing });
    }
    for (const i of containers) if (!CONTAINER_MATERIAL.test(text(i))) gaps.push({ i, missing: 'material' });
    if (!gaps.length) return met('each individually priced casket and outer burial container is described', itemEvidence((caskets[0] ?? containers[0])!));
    const first = gaps[0]!;
    const more = gaps.length > 1 ? ` (and ${gaps.length - 1} more)` : '';
    return violation(`"${first.i.label}" is priced individually but does not name its ${first.missing}${more}`, itemEvidence(first.i));
  },

  'TX-006': ({ x }) => {
    if (x.licenseNumber) return met('the list shows the establishment license number', { quote: x.licenseNumber, page: null });
    if (LICENSE.test(allText(x))) return met('the list mentions a license number');
    return violation('the list does not show the funeral establishment’s license number', NONE);
  },

  'TX-004': ({ x, corpus, thresholds }) => {
    if (insuranceItems(x).length) return na('the list offers filing life insurance claims itself');
    if (!/\binsurance\b/.test(allText(x))) return na('the list does not mention paying with life insurance');
    const w = align(normalize(TX_RULESET.notices['N-tx-third-party-insurance'].t), corpus.text);
    if (w.score >= thresholds.match) return met('the statement about third-party claim filing fees is on the list');
    return violation('the list mentions insurance and does not offer claim filing, and the statement about third-party claim filing fees is not on it; it is required only if payment is due before insurance pays out', NONE);
  },

};

export type TexasOutcome = { check: TexasCheck; outcome: Outcome };

// Where the state came from: the uploader's choice wins over the list's address.
export type Jurisdiction = { state: string | null; source: 'upload' | 'address' | 'none' };
export function jurisdictionOf(x: GplExtraction, state: string | null | undefined): Jurisdiction {
  if (state) return { state, source: 'upload' };
  return isTexas(x) ? { state: 'TX', source: 'address' } : { state: null, source: 'none' };
}

// A notice the federal check may read as a weakened copy of the selection notice, but that Texas
// requires of a crematory (Occupations Code §651.4055(c)).
export function isCrematoryNotice(text: string): boolean {
  const n = normalize(text);
  return n.includes('you may choose only the items you desire') && /describing the goods and services you selected/.test(n)
    && !/will include a charge for our basic services/.test(n);
}

// Runs only for a Texas provider; elsewhere there is nothing to report.
export function runTexasChecks(x: GplExtraction, corpus: Corpus, matches: Matches, thresholds: Ctx['thresholds'], where: Jurisdiction): TexasOutcome[] {
  if (where.state !== 'TX') return [];
  const ctx: Ctx = { x, corpus, matches, thresholds };
  return TX_RULESET.checks.map((check) => ({ check, outcome: TEXAS_CHECKS[check.id](ctx) }));
}
