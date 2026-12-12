/** The tax fixture is a byte copy of de_backend's, at the pinned commit (PLAN §6). */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');
const source = JSON.parse(readFileSync(join(root, 'fixtures/tax/SOURCE.json'), 'utf8'));
const versions = JSON.parse(readFileSync(join(root, 'env/versions.json'), 'utf8'));
const local = readFileSync(join(root, 'fixtures/tax/tax_cases.json'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const backendRepo = join(root, '.stack/de_backend');

test('fixture matches its recorded sha256', () => {
  expect(sha(local)).toBe(source.sha256);
});

test('fixture was copied at the pinned de_backend commit', () => {
  expect(source.ref).toBe(versions.de_backend.ref);
});

// Compares with the git object, not the working tree, so a CRLF checkout on Windows can't skew it.
(existsSync(join(backendRepo, '.git')) ? test : test.skip)('fixture is byte-equal to de_backend at the pinned commit', () => {
  const pinned = execFileSync('git', ['-C', backendRepo, 'show', `${source.ref}:${source.path}`]);
  expect(sha(pinned)).toBe(sha(local));
});
