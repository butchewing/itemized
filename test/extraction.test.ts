import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExtractionError, parseExtraction } from '../src/extraction';

const raw = () => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/extractions/syn-01.pdf.json'), 'utf8'));
const withRange = (range: unknown) => {
  const x = raw();
  const i = x.items.findIndex((it: { priceRange: unknown }) => it.priceRange !== null);
  x.items[i] = { ...x.items[i], priceRange: range, priceText: '$995 to $11,950' };
  return { x, i };
};

describe('parseExtraction price ranges', () => {
  it('keeps a full range', () => {
    const { x, i } = withRange([995, 11950]);
    expect(parseExtraction(x).items[i]!.priceRange).toEqual([995, 11950]);
  });
  it('drops a range with an unreadable bound and keeps the printed price text', () => {
    const { x, i } = withRange([995, null]);
    const item = parseExtraction(x).items[i]!;
    expect(item.priceRange).toBeNull();
    expect(item.priceText).toBe('$995 to $11,950');
  });
  it('still rejects a range that is not two values, or not numbers', () => {
    expect(() => parseExtraction(withRange([995]).x)).toThrow(ExtractionError);
    expect(() => parseExtraction(withRange([995, 'lots']).x)).toThrow(ExtractionError);
  });
});
