import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ruleset from '../prep/rules/ftc-453@2026.1.json';
import { parseExtraction, type GplExtraction } from '../src/extraction';
import { renderLetterHtml } from '../src/letter';
import { runChecks } from '../src/rules/engine';
import { jurisdictionOf } from '../src/rules/states';

const AUDIT_DATE = new Date('2026-10-26T00:00:00Z');
const load = (f: string): GplExtraction => parseExtraction(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/extractions', f), 'utf8')));
const inArizona = (x: GplExtraction): GplExtraction => ({ ...x, address: '418 Larkspur Avenue, Mesa Bend, AZ 85999' });
const byCheck = (x: GplExtraction, state: string | null = null) =>
  Object.fromEntries(runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf', state }).findings.map((f) => [f.checkId, f.verdict]));

describe('Arizona: partial federal exemption (52 FR 39376, 1987)', () => {
  it('recognizes an Arizona address, and a chosen state', () => {
    expect(jurisdictionOf(inArizona(load('syn-01.pdf.json')), null)).toEqual({ state: 'AZ', source: 'address' });
    expect(jurisdictionOf(load('syn-01.pdf.json'), 'AZ')).toEqual({ state: 'AZ', source: 'upload' });
  });
  it('price-list checks (453.2) do not apply; misrepresentation and required-purchase checks (453.3(a)-(d), 453.4) still do', () => {
    // syn-03: no embalming disclosure (453.3(a)), cremation only with a casket (453.4(a)), missing alt-container disclosure (453.3(b)).
    const v = byCheck(inArizona(load('syn-03.pdf.json')));
    expect(v['C-030']).toBe('fail');
    expect(v['C-041']).toBe('fail');
    expect(v['C-044']).toBe('fail');
    // syn-06: no provider name and ranges without the complete-list statement, all 453.2.
    const w = byCheck(inArizona(load('syn-06.pdf.json')));
    expect([w['C-002'], w['C-072'], w['C-073']]).toEqual(['not_applicable', 'not_applicable', 'not_applicable']);
    expect(byCheck(load('syn-06.pdf.json'))['C-002']).toBe('fail');
  });
  it('runs no Texas checks and says why in the letter', () => {
    const x = inArizona(load('syn-06.pdf.json'));
    const report = runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf' });
    expect(report.rulesets).toEqual(['ftc-453@2026.1']);
    const html = renderLetterHtml({ extraction: x, report, modelName: 'm', date: AUDIT_DATE, uploadedAt: AUDIT_DATE, docSha256: 'abc' });
    expect(html).toContain('Arizona holds a partial exemption from the federal Funeral Rule (52 FR 39376, October 21, 1987)');
    expect(html).toContain('16 CFR 453.3(a)–(d) and 453.4');
  });
});
