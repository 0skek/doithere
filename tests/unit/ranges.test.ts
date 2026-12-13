import { describe, expect, it } from 'vitest';
import { parseRanges } from '../../src/lib/pdfRender';

describe('parseRanges (split / page pickers)', () => {
  it('parses singles, ranges and open ends', () => {
    expect(parseRanges('1-3, 5, 8-', 10)).toEqual({ groups: [[1, 2, 3], [5], [8, 9, 10]] });
    expect(parseRanges('-2', 5)).toEqual({ groups: [[1, 2]] });
  });

  it('accepts en dashes and semicolons, and reverse ranges', () => {
    expect(parseRanges('4–2; 1', 4)).toEqual({ groups: [[4, 3, 2], [1]] });
  });

  it.each([
    ['', 'Enter at least one page'],
    ['abc', 'isn\'t a page or range'],
    ['0', 'Pages start at 1'],
    ['3-12', 'goes past the end'],
  ])('rejects %j', (input, msg) => {
    const r = parseRanges(input, 10);
    expect('error' in r && r.error).toContain(msg);
  });
});
