import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ruleset from '../prep/rules/ftc-453@2026.1.json';
import tx from '../prep/rules/tx-651@2026.2.json';
import { parseExtraction, type ExtractedItem, type GplExtraction } from '../src/extraction';
import { fixPromptText, renderLetterHtml } from '../src/letter';
import { runChecks } from '../src/rules/engine';
import synLabels from '../prep/synthetic/labels.json';
import { jurisdictionOf } from '../src/rules/states';
import { isCrematoryNotice, isTexas } from '../src/rules/texas';
import type { Verdict } from '../src/rules/types';

const FIXTURES = join(import.meta.dirname, 'fixtures/extractions');
const load = (file: string): GplExtraction => parseExtraction(JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')));
const AUDIT_DATE = new Date('2026-10-26T00:00:00Z');

const texasVerdicts = (x: GplExtraction, input: 'pdf' | 'images' = 'pdf') => {
  const r = runChecks(x, ruleset, { auditDate: AUDIT_DATE, input });
  const out: Record<string, Verdict> = {};
  for (const f of r.findings.filter((f) => f.checkId.startsWith('TX-'))) out[f.checkId] = f.verdict;
  return { out, rulesets: r.rulesets };
};

const STATUTE = tx.notices['N-tx-selection'].t;
const CREMATORY = tx.notices['N-tx-crematory'].t;
const THIRD_PARTY = tx.notices['N-tx-third-party-insurance'].t;
const FEDERAL_MIN =
  'The goods and services shown below are those we can provide to our customers. You may choose only the items you desire. If legal or other requirements mean you must buy any items you did not specifically ask for, we will explain the reason in writing on the statement we provide describing the funeral goods and services you selected.';
const BASIC_NO_OVERHEAD = STATUTE.replace('basic services and overhead', 'basic services');

// syn-02 is a Texas list with the full statutory notice; each case changes one thing.
const base = () => load('syn-02.pdf.json');
const withNotices = (x: GplExtraction, ...texts: string[]): GplExtraction => ({
  ...x,
  disclosures: [...x.disclosures.filter((d) => d.id !== 'D-selection'), ...texts.map((t) => ({ id: 'D-selection' as const, text: t, page: 1 }))],
});
const item = (label: string, price: number | null, priceText: string | null, includesText: string | null = null): ExtractedItem => ({
  category: 'other', label, price, priceRange: null, priceText, includesText, page: 1,
});
const withItems = (x: GplExtraction, ...items: ExtractedItem[]): GplExtraction => ({ ...x, items: [...x.items, ...items] });

describe('Texas checks run only for a Texas provider', () => {
  it('recognizes Texas addresses', () => {
    expect(isTexas({ ...base(), address: '72 Quarry Mill Road, Hollis Springs, TX 76999' })).toBe(true);
    expect(isTexas({ ...base(), address: '1 Main St, Austin, Texas' })).toBe(true);
    expect(isTexas({ ...base(), address: '100 Main Street, Yourtown, USA 12345' })).toBe(false);
    expect(isTexas({ ...base(), address: null })).toBe(false);
    // A street number in the Texas ZIP range is not a ZIP code.
    expect(isTexas({ ...base(), address: '75012 Ocean Avenue, Carmel, CA 93921' })).toBe(false);
    expect(isTexas({ ...base(), address: '500 Main St, Lubbock 79401' })).toBe(true);
  });

  it('adds no Texas findings or ruleset for the FTC template', () => {
    const { out, rulesets } = texasVerdicts(load('ftc-sample1-gpl-template.pdf.json'));
    expect(out).toEqual({});
    expect(rulesets).toEqual(['ftc-453@2026.1']);
  });

  it('names both rulesets for a Texas list', () => {
    expect(texasVerdicts(base()).rulesets).toEqual(['ftc-453@2026.1', 'tx-651@2026.2']);
  });
});

describe('TX-002 selection notice: statute vs TFSC rule', () => {
  it('passes the statutory wording', () => {
    expect(texasVerdicts(withNotices(base(), STATUTE)).out['TX-002']).toBe('pass');
  });
  it('flags the federal minimum (no basic-services sentence) for review, never pass', () => {
    expect(texasVerdicts(withNotices(base(), FEDERAL_MIN)).out['TX-002']).toBe('review');
  });
  it('leaves a notice the federal check does not accept to the federal check', () => {
    expect(texasVerdicts(load('syn-11.pdf.json')).out['TX-002']).toBe('not_applicable');
  });
  it('flags "basic services" without "and overhead" for review', () => {
    expect(texasVerdicts(withNotices(base(), BASIC_NO_OVERHEAD)).out['TX-002']).toBe('review');
  });
});

describe('TX-003 crematory notice', () => {
  const crematory = (x: GplExtraction) => ({ ...x, providerName: 'Hollis Springs Funeral Home and Crematory' });
  it('does not apply when the list does not say it runs a crematory', () => {
    expect(texasVerdicts(base()).out['TX-003']).toBe('not_applicable');
  });
  it('the establishment notice alone does not count as the crematory notice', () => {
    expect(texasVerdicts(crematory(withNotices(base(), STATUTE))).out['TX-003']).toBe('review');
  });
  it('passes when both notices are on a combined list', () => {
    expect(texasVerdicts(crematory(withNotices(base(), STATUTE, CREMATORY))).out['TX-003']).toBe('pass');
  });
  it('a crematory license number or the provider\'s retort room makes the provider a crematory', () => {
    const with_ = (text: string) => texasVerdicts({ ...base(), disclosures: [...base().disclosures, { id: 'unknown', text, page: 2 }] }).out['TX-003'];
    expect(with_('Cremation is performed at our care center (TFSC Crematory #9001).')).toBe('review');
    expect(with_('15-minute witness cremation in our Bluebonnet Retort Room · up to 5 people')).toBe('review');
    expect(with_('The crematory fee is paid to the crematory we use.')).toBe('not_applicable');
  });
  it('a third-party crematory fee does not make the provider a crematory', () => {
    const x = withItems(base(), item('Crematory fee (paid to Lone Oak Crematory)', 350, '$350'));
    expect(texasVerdicts(x).out['TX-003']).toBe('not_applicable');
  });
});

describe('TX-001 life insurance claim filing', () => {
  it('does not apply when the list does not offer it', () => {
    expect(texasVerdicts(base()).out['TX-001']).toBe('not_applicable');
  });
  it('passes a priced service, and a no-charge one', () => {
    expect(texasVerdicts(withItems(base(), item('Filing life insurance claim', 75, '$75'))).out['TX-001']).toBe('pass');
    expect(texasVerdicts(withItems(base(), item('Insurance claim processing', null, 'No charge'))).out['TX-001']).toBe('pass');
  });
  it('fails a listed service with a blank price', () => {
    expect(texasVerdicts(withItems(base(), item('Filing life insurance claim', null, '$______'))).out['TX-001']).toBe('fail');
  });
  it('reviews a listed service with no price text at all (it may be free)', () => {
    expect(texasVerdicts(withItems(base(), item('Filing life insurance claim', null, null))).out['TX-001']).toBe('review');
  });
  it('reviews an unreadable price instead of failing', () => {
    expect(texasVerdicts(withItems(base(), item('Filing life insurance claim', null, 'see staff 7'))).out['TX-001']).toBe('review');
  });
  it('on photos, a blank still fails because it is printed on the page', () => {
    expect(texasVerdicts(withItems(base(), item('Filing life insurance claim', null, '$______')), 'images').out['TX-001']).toBe('fail');
  });
});

describe('TX-004 third-party insurance statement', () => {
  const mentionsInsurance = (x: GplExtraction) => withItems(x, item('Funeral package', 5000, '$5,000', 'We accept assignment of life insurance policies.'));
  it('does not apply without any mention of insurance', () => {
    expect(texasVerdicts(base()).out['TX-004']).toBe('not_applicable');
  });
  it('reviews when insurance is mentioned, claim filing is not offered and the statement is missing', () => {
    expect(texasVerdicts(mentionsInsurance(base())).out['TX-004']).toBe('review');
  });
  it('passes with the statement', () => {
    const x = mentionsInsurance(base());
    expect(texasVerdicts({ ...x, disclosures: [...x.disclosures, { id: 'unknown', text: THIRD_PARTY, page: 2 }] }).out['TX-004']).toBe('pass');
  });
  it('does not apply when the home files claims itself', () => {
    expect(texasVerdicts(withItems(mentionsInsurance(base()), item('Filing life insurance claim', 75, '$75'))).out['TX-004']).toBe('not_applicable');
  });
});


describe('the letter for a Texas list', () => {
  const x = withNotices(base(), BASIC_NO_OVERHEAD);
  const report = runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf' });
  const html = renderLetterHtml({ extraction: x, report, modelName: 'Meta’s Muse Spark 1.3', date: AUDIT_DATE, uploadedAt: AUDIT_DATE, docSha256: 'abc123def456' });
  it('explains a Texas review as a question of law, not a misread', () => {
    const i = html.indexOf('Selection notice includes');
    const section = html.slice(i, html.indexOf('</li>', i));
    expect(section).toContain('depends on how the law is read');
    expect(section).not.toContain('could not read or match');
  });
  it('names Texas in the fix prompt and the ruleset line', () => {
    expect(fixPromptText(report)).toContain('and the price-list requirements Texas adds');
    expect(html).toContain('and Texas price-list requirements, ruleset tx-651@2026.2');
  });
});

describe('Texas ruleset metadata', () => {
  it('says whether each check rests on the statute or a TFSC rule', () => {
    expect(Object.fromEntries(tx.checks.map((c) => [c.id, c.basis]))).toEqual({
      'TX-001': 'statute', 'TX-002': 'statute', 'TX-003': 'statute', 'TX-004': 'agency_rule',
      'TX-005': 'agency_rule', 'TX-006': 'agency_rule',
    });
    for (const c of tx.checks) expect(Object.keys(tx.basis_values)).toContain(c.basis);
  });
  it('points every check at the sections of law it rests on', () => {
    for (const c of tx.checks) {
      expect(c.sections.length, c.id).toBeGreaterThan(0);
      for (const s of c.sections) expect(s, c.id).toMatch(/^us-tx\/(occ|22tac)\/\d+\.\d+$/);
    }
  });
  it('a statute-based check can still fail a list', () => {
    expect(texasVerdicts(withItems(base(), item('Filing life insurance claim', null, '$______'))).out['TX-001']).toBe('fail');
  });
});

describe('synthetic Texas lists against labels.json', () => {
  // The fixtures' model (Muse Spark 1.3) sometimes reads syn-14's printed blank as no price text, which
  // may mean no charge, so it reviews. Muse Spark Open, the production model, reads the blank and fails it.
  const ALSO: Record<string, Verdict> = { 'syn-14 TX-001': 'review' };
  for (const doc of synLabels.documents.filter((d) => d.id !== 'syn-07')) {
    it(doc.id, () => {
      const { out } = texasVerdicts(load(`${doc.id}.pdf.json`));
      for (const id of ['TX-001', 'TX-002', 'TX-003', 'TX-004', 'TX-005', 'TX-006']) {
        const label = (doc.checks as Record<string, { expected: string }>)[id]!.expected;
        const want = out[id] === ALSO[`${doc.id} ${id}`] ? out[id] : label;
        expect(out[id], `${doc.id} ${id}`).toBe(want);
      }
    });
  }
});

describe('the state chosen at upload', () => {
  const ca = { ...base(), address: '1 Main St, Carmel, CA 93921' };
  it('runs Texas checks for a list without a Texas address when Texas is chosen', () => {
    const r = runChecks(ca, ruleset, { auditDate: AUDIT_DATE, input: 'pdf', state: 'TX' });
    expect(r.rulesets).toEqual(['ftc-453@2026.1', 'tx-651@2026.2']);
    expect(r.jurisdiction).toEqual({ state: 'TX', source: 'upload' });
  });
  it('another state wins over a Texas address', () => {
    const r = runChecks(base(), ruleset, { auditDate: AUDIT_DATE, input: 'pdf', state: 'OK' });
    expect(r.rulesets).toEqual(['ftc-453@2026.1']);
    expect(r.jurisdiction).toEqual({ state: 'OK', source: 'upload' });
  });
  it('falls back to the address, and says when there is nothing to go on', () => {
    expect(jurisdictionOf(base(), null)).toEqual({ state: 'TX', source: 'address' });
    expect(jurisdictionOf(ca, null)).toEqual({ state: null, source: 'none' });
  });
  it('the letter says why state checks did or did not run', () => {
    const letter = (x: GplExtraction, state: string | null) =>
      renderLetterHtml({ extraction: x, report: runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf', state }), modelName: 'm', date: AUDIT_DATE, uploadedAt: AUDIT_DATE, docSha256: 'abc' });
    expect(letter(ca, 'TX')).toContain('Texas requirements were checked because Texas was chosen as the funeral home’s state.');
    expect(letter(base(), null)).toContain('Texas requirements were checked because the list’s address is in Texas.');
    expect(letter(base(), 'OK')).toContain('Oklahoma was chosen as the funeral home’s state. Itemized does not check Oklahoma law');
    expect(letter({ ...ca, address: null }, null)).toContain('the list shows no address, and no state was chosen');
  });
});

describe('a combined funeral home and crematory in Texas', () => {
  it('recognizes the crematory notice, and not the establishment notice, as the crematory form', () => {
    expect(isCrematoryNotice(CREMATORY)).toBe(true);
    expect(isCrematoryNotice(STATUTE)).toBe(false);
    expect(isCrematoryNotice(FEDERAL_MIN)).toBe(false);
  });
  it('a C-083 review aimed only at the crematory notice passes once TX-003 has found it', () => {
    const x = { ...withNotices(base(), STATUTE, CREMATORY), providerName: 'Hollis Springs Funeral Home and Crematory' };
    const semantic = { 'C-083': { id: 'C-083', applies: true, concern: true, quote: CREMATORY, page: 1, explanation: 'second notice omits the basic services sentence' } };
    const r = runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf', semantic: semantic as never });
    const f = r.findings.find((f) => f.checkId === 'C-083');
    expect(r.findings.find((f) => f.checkId === 'TX-003')?.verdict).toBe('pass');
    expect(f?.verdict).toBe('pass');
  });
});

describe('parseState', () => {
  it('accepts a USPS code, treats blank as not given, and rejects anything else', async () => {
    const { parseState } = await import('../src/audit');
    expect(parseState('TX')).toBe('TX');
    expect(parseState('DC')).toBe('DC');
    expect(parseState('')).toBeNull();
    expect(parseState(null)).toBeNull();
    expect(parseState('tx')).toBeUndefined();
    expect(parseState('Texas')).toBeUndefined();
    expect(parseState('constructor')).toBeUndefined();
  });
});

describe('TX-005 casket and outer burial container descriptions', () => {
  const casket = (label: string): ExtractedItem => ({ ...item(label, 2795, '$2,795'), category: 'caskets' });
  const vault = (label: string): ExtractedItem => ({ ...item(label, 1095, '$1,095'), category: 'outer_burial_containers' });
  const ranges = (x: GplExtraction) => ({ ...x, items: x.items.filter((i) => !(['caskets', 'outer_burial_containers'].includes(i.category) && i.price !== null)) });
  const v = (...items: ExtractedItem[]) => texasVerdicts(withItems(ranges(base()), ...items)).out['TX-005'];
  it('does not apply to ranges', () => {
    expect(texasVerdicts(ranges(base())).out['TX-005']).toBe('not_applicable');
  });
  it('passes caskets that name material and lining, and containers that name material', () => {
    expect(v(casket('18 gauge steel casket, bronze tone, crepe interior'), casket('Solid cherry casket with velvet interior'),
      casket('32 oz. bronze casket, silk lined'), casket('Cardboard cremation casket, cotton lining'), vault('Concrete grave liner'), vault('12 gauge galvanized steel vault'))).toBe('pass');
  });
  it('reviews a casket without a named wood type or a lining', () => {
    expect(v(casket('Oak-stained soft-wood casket, crepe interior'))).toBe('review');
    expect(v(casket('Solid poplar casket, satin finish'))).toBe('review');
    expect(v(casket('Bronze casket, velvet interior'))).toBe('review');
  });
  it('reviews a container that does not name its material', () => {
    expect(v(vault('Standard burial vault'))).toBe('review');
  });
});

describe('TX-006 license number', () => {
  it('passes with the transcribed license number, or a license number in the text', () => {
    expect(texasVerdicts({ ...base(), licenseNumber: 'Funeral Establishment License No. 1234' }).out['TX-006']).toBe('pass');
    expect(texasVerdicts(withItems({ ...base(), licenseNumber: null }, item('Funeral establishment lic. #4F017', null, null))).out['TX-006']).toBe('pass');
  });
  it('reviews a list without one', () => {
    expect(texasVerdicts({ ...base(), licenseNumber: null }).out['TX-006']).toBe('review');
  });
  it('a read made before the field existed parses with no license number', () => {
    const { licenseNumber: _, ...old } = base();
    expect(parseExtraction(JSON.parse(JSON.stringify(old))).licenseNumber).toBeNull();
  });
});
