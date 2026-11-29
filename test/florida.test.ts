import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ruleset from '../prep/rules/ftc-453@2026.1.json';
import { parseExtraction, type ExtractedItem, type GplExtraction } from '../src/extraction';
import { fixPromptText, renderLetterHtml } from '../src/letter';
import { runChecks } from '../src/rules/engine';
import { isFlorida } from '../src/rules/florida';
import type { Verdict } from '../src/rules/types';

const AUDIT_DATE = new Date('2026-10-26T00:00:00Z');
const load = (f: string): GplExtraction => parseExtraction(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/extractions', f), 'utf8')));
// syn-01 moved to Florida: caskets and outer burial containers as ranges, the federal notice only.
const base = (): GplExtraction => ({ ...load('syn-01.pdf.json'), address: '418 Larkspur Avenue, Coral Bend, FL 33999' });
const fl = (x: GplExtraction, state: string | null = null) => {
  const r = runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf', state });
  const out: Record<string, Verdict> = {};
  for (const f of r.findings.filter((f) => f.checkId.startsWith('FL-'))) out[f.checkId] = f.verdict;
  return { out, r };
};
const note = (x: GplExtraction, text: string): GplExtraction => ({ ...x, disclosures: [...x.disclosures, { id: 'unknown', text, page: 2 }] });
const item = (label: string, category: ExtractedItem['category'], price: number | null, range: [number, number] | null = null): ExtractedItem => ({
  category, label, price, priceRange: range, priceText: price ? `$${price}` : range ? `$${range[0]} to $${range[1]}` : null, includesText: null, page: 1,
});
const STATEMENTS = 'You will be charged for only those items you select. There may be other charges for other items or other services.';

describe('Florida checks run only for a Florida provider', () => {
  it('recognizes Florida addresses', () => {
    expect(isFlorida(base())).toBe(true);
    expect(isFlorida({ ...base(), address: '1 Main St, Tampa, Florida' })).toBe(true);
    expect(isFlorida({ ...base(), address: '32 Elm St, Austin, TX 78701' })).toBe(false);
  });
  it('names the Florida ruleset, and none for a Texas list', () => {
    expect(fl(base()).r.rulesets).toEqual(['ftc-453@2026.1', 'fl-497@2026.1']);
    expect(fl(load('syn-01.pdf.json')).r.rulesets).toEqual(['ftc-453@2026.1', 'tx-651@2026.2']);
    expect(fl(load('syn-01.pdf.json'), 'FL').r.rulesets).toEqual(['ftc-453@2026.1', 'fl-497@2026.1']);
  });
});

describe('FL-001 lowest- and highest-priced items', () => {
  it('reviews caskets and containers given only as ranges', () => {
    expect(fl(base()).out['FL-001']).toBe('review');
  });
  it('does not apply when they are priced individually', () => {
    const x = load('syn-17.pdf.json');
    expect(fl({ ...x, address: '1 Main St, Tampa, FL 33601' }).out['FL-001']).toBe('not_applicable');
  });
});

describe('FL-002 the three statements', () => {
  it('reviews a list with only the federal notice', () => {
    expect(fl(base()).out['FL-002']).toBe('review');
  });
  it('passes once the two Florida statements are added', () => {
    expect(fl(note(base(), STATEMENTS)).out['FL-002']).toBe('pass');
  });
});

describe('FL-003 preneed charges', () => {
  it('does not apply without preneed', () => {
    expect(fl(base()).out['FL-003']).toBe('not_applicable');
  });
  it('reviews preneed without a processing charge, and passes with one', () => {
    const pre = note(base(), 'We offer preneed funeral contracts.');
    expect(fl(pre).out['FL-003']).toBe('review');
    expect(fl({ ...pre, items: [...pre.items, item('Preneed contract processing and filing fee', 'other', 95)] }).out['FL-003']).toBe('pass');
  });
});

describe('the letter for a Florida list', () => {
  const x = base();
  const report = fl(x).r;
  const html = renderLetterHtml({ extraction: x, report, modelName: 'm', date: AUDIT_DATE, uploadedAt: AUDIT_DATE, docSha256: 'abc' });
  it('names Florida in the ruleset line, the state sentence and the fix prompt', () => {
    expect(html).toContain('and Florida price-list requirements, ruleset fl-497@2026.1');
    expect(html).toContain('Florida requirements were checked because the list’s address is in Florida.');
    expect(fixPromptText(report)).toContain('and the price-list requirements Florida adds');
  });
});
