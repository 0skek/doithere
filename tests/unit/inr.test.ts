import { describe, expect, it } from 'vitest';
import { inr, paise, rupeesInWords, wordsIndian } from '../../src/lib/inr';

describe('Indian number words', () => {
  it.each([
    [0, 'Zero'],
    [15, 'Fifteen'],
    [101, 'One Hundred One'],
    [12_500, 'Twelve Thousand Five Hundred'],
    [1_00_000, 'One Lakh'],
    [1_23_45_678, 'One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight'],
    [100_00_00_000, 'One Hundred Crore'],
  ])('%i → %s', (n, words) => expect(wordsIndian(n)).toBe(words));

  it('writes paise and "Only" like an invoice', () => {
    expect(rupeesInWords(12_500.5)).toBe('Rupees Twelve Thousand Five Hundred and Fifty Paise Only');
    expect(rupeesInWords(7)).toBe('Rupees Seven Only');
  });

  it('groups digits the Indian way', () => {
    expect(inr(1234567.8)).toBe('12,34,567.80');
  });

  it('rounds to paise without float surprises', () => {
    expect(paise(1.005)).toBe(1.01);
    expect(paise(0.1 + 0.2)).toBe(0.3);
  });
});
