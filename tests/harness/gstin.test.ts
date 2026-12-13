import { fakeGstin, gstinCheckChar } from '../../lib/gstin';

// The GST portal's published sample GSTIN; its check character is V.
test('check character matches a known valid GSTIN', () => {
  expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
});

test('fake GSTINs have the GSTIN shape, the state code and a valid check character', () => {
  for (const [state, seq] of [['29', 1], ['07', 9999], ['27', 0]] as const) {
    const g = fakeGstin(state, seq);
    expect(g).toMatch(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/);
    expect(g.startsWith(state)).toBe(true);
    expect(g[14]).toBe(gstinCheckChar(g.slice(0, 14)));
    expect(g.slice(2, 7)).toBe('ETEST');
  }
});

test('bad input is refused', () => {
  expect(() => fakeGstin('9', 1)).toThrow();
  expect(() => fakeGstin('29', 10000)).toThrow();
});
