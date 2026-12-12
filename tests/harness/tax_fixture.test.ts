/** The tax fixture is a byte copy of de_backend's, at the pinned commit (PLAN §6). */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const source = JSON.parse(readFileSync(join(root, 'fixtures/tax/SOURCE.json'), 'utf8'));
const versions = JSON.parse(readFileSync(join(root, 'env/versions.json'), 'utf8'));
const local = readFileSync(join(root, 'fixtures/tax/tax_cases.json'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

test('fixture matches its recorded sha256', () => {
  expect(sha(local)).toBe(source.sha256);
});

test('fixture was copied at the pinned de_backend commit', () => {
  expect(source.ref).toBe(versions.de_backend.ref);
});

const pinned = join(root, '.stack/de_backend', source.path);
(existsSync(pinned) ? test : test.skip)('fixture is byte-equal to the pinned de_backend checkout', () => {
  expect(sha(readFileSync(pinned))).toBe(sha(local));
});
