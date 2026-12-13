/**
 * Synthetic, checksum-valid GSTINs for test stores. The PAN part is built from
 * the sequence number; the letters "ETEST" mark it as fake. A
 * GSTIN is a public business identifier, not a secret, and these belong to no one.
 */
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN check character (mod-36, alternate weights 1 and 2). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const v = CHARS.indexOf(first14[i]);
    if (v < 0) throw new Error(`invalid GSTIN character ${first14[i]}`);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

/**
 * stateCode: 2-digit GST state code. seq: 0..9999 to make it unique in a run.
 * Shape: SS + PAN (AAAAA9999A) + entity digit + Z + check.
 */
export function fakeGstin(stateCode: string, seq: number): string {
  if (!/^\d{2}$/.test(stateCode)) throw new Error(`bad state code ${stateCode}`);
  if (!Number.isInteger(seq) || seq < 0 || seq > 9999) throw new Error(`bad seq ${seq}`);
  const pan = `ETEST${String(seq).padStart(4, '0')}T`;
  const first14 = `${stateCode}${pan}1Z`;
  return first14 + gstinCheckChar(first14);
}
