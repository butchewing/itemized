import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ruleset from '../prep/rules/ftc-453@2026.1.json';
import { parseExtraction, type GplExtraction } from '../src/extraction';
import { fixPromptText, renderLetterHtml } from '../src/letter';
import { runChecks } from '../src/rules/engine';
import { isOhio } from '../src/rules/ohio';

const AUDIT_DATE = new Date('2026-10-26T00:00:00Z');
const load = (f: string): GplExtraction => parseExtraction(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/extractions', f), 'utf8')));
const inOhio = (x: GplExtraction): GplExtraction => ({ ...x, address: '418 Larkspur Avenue, Cedar Bend, OH 43999' });
const oh = (x: GplExtraction) => runChecks(x, ruleset, { auditDate: AUDIT_DATE, input: 'pdf' });
const v = (x: GplExtraction) => oh(x).findings.find((f) => f.checkId === 'OH-001')?.verdict;

describe('Ohio', () => {
  it('recognizes Ohio addresses', () => {
    expect(isOhio(inOhio(load('syn-01.pdf.json')))).toBe(true);
    expect(isOhio({ ...load('syn-01.pdf.json'), address: '9 Elm St, Dayton, Ohio' })).toBe(true);
    expect(isOhio(load('syn-01.pdf.json'))).toBe(false);
  });
  it('passes an embalming statement that keeps "Except in certain special cases"', () => {
    expect(oh(inOhio(load('syn-01.pdf.json'))).rulesets).toEqual(['ftc-453@2026.1', 'oh-4717@2026.1']);
    expect(v(inOhio(load('syn-01.pdf.json')))).toBe('pass');
  });
  it('reviews one that leaves it out (federally optional)', () => {
    expect(v(inOhio(load('syn-02.pdf.json')))).toBe('review');
  });
  it('does not apply without an embalming statement', () => {
    expect(v(inOhio(load('syn-03.pdf.json')))).toBe('not_applicable');
  });
  it('the letter and fix prompt name Ohio', () => {
    const x = inOhio(load('syn-02.pdf.json'));
    const report = oh(x);
    const html = renderLetterHtml({ extraction: x, report, modelName: 'm', date: AUDIT_DATE, uploadedAt: AUDIT_DATE, docSha256: 'abc' });
    expect(html).toContain('and Ohio price-list requirements, ruleset oh-4717@2026.1');
    expect(html).toContain('Ohio requirements were checked because the list’s address is in Ohio.');
    expect(fixPromptText(report)).toContain('the price-list requirements Ohio adds');
  });
});
