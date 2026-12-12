import { makeRunId, RUN_ID_RE, runId, tag, tagCode, tagEmail } from '../../lib/run';

describe('run id (PLAN §3 rule 3)', () => {
  it('is E2E-<yyyymmdd-hhmm>-<sha7> in IST', () => {
    // 2026-12-11 20:00 UTC = 2026-12-12 01:30 IST
    const id = makeRunId(new Date('2026-12-11T20:00:00Z'), { GITHUB_SHA: 'ABCDEF1234567890' });
    expect(id).toBe('E2E-20261212-0130-abcdef1');
    expect(RUN_ID_RE.test(id)).toBe(true);
  });

  it('refuses to tag without a run id from global setup', () => {
    expect(() => runId({})).toThrow(/E2E_RUN_ID/);
    expect(() => runId({ E2E_RUN_ID: 'whatever' })).toThrow();
  });

  it('every tag contains the run id (case-insensitively)', () => {
    const id = 'E2E-20261212-0130-abcdef1';
    expect(tag('DQ Test Fashion', id)).toBe(`DQ Test Fashion [${id}]`);
    const a = tagCode('S', id);
    const b = tagCode('S', id);
    expect(a).not.toBe(b);
    expect(a.toLowerCase()).toContain(id.toLowerCase());
    expect(a).toBe(a.toUpperCase());
    expect(tagEmail('customer1', id)).toBe(`customer1+${id.toLowerCase()}@e2e.test`);
  });
});
