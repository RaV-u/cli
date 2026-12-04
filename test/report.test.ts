import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepare } from '../src/commands/prepare.js';
import { report, reportChecksum, ReportError, verifyReport } from '../src/commands/report.js';
import type { Config } from '../src/config.js';
import { State } from '../src/state.js';
import { listSource, now, registrations, testConfig } from './helpers.js';

let state: State;
let config: Config;

// s1 and s4 are staged, s2 and s3 were rejected
beforeEach(async () => {
  state = State.open(':memory:');
  config = testConfig(mkdtempSync(join(tmpdir(), 'harambee-report-')));
  await prepare({ config, source: listSource(registrations), state, now }, 'Nov');
});

afterEach(() => {
  state.close();
});

const deps = () => ({ state, config });

describe('report', () => {
  it('shows a batch that has only been staged', () => {
    const md = report(deps(), 'Nov');
    expect(md).toContain('# Reconciliation: Nov');
    expect(md).toContain('| Requested | 2 | 55.00 |');
    expect(md).toContain('| Staged, not yet started | 2 | 55.00 |');
    expect(md).toContain('| Paid | 0 | 0.00 |');
  });

  it('splits the money by what the payments did', () => {
    state.recordPaymentStatus('s1', 'PAID');
    state.recordPaymentStatus('s4', 'FAILED');
    const md = report(deps(), 'Nov');
    expect(md).toContain('| Paid | 1 | 30.00 |');
    expect(md).toContain('| Failed | 1 | 25.00 |');
    expect(md).toContain('| Staged, not yet started | 0 | 0.00 |');
  });

  it('lists why people were left out', () => {
    const md = report(deps(), 'Nov');
    expect(md).toContain('| Invalid phone number | 1 |');
    expect(md).toContain('| s2 | Duplicate registration | same phone as s1 |');
  });

  it('can write the rows as csv', () => {
    state.recordPaymentStatus('s1', 'PAID');
    const rows = parse(report(deps(), 'Nov', 'csv'), { columns: true }) as Record<string, string>[];
    expect(rows.map((r) => `${r['submission_id']}:${r['status']}:${r['amount']}`)).toEqual([
      's1:paid:30.00',
      's4:staged:25.00',
      's2:rejected:',
      's3:rejected:',
    ]);
  });

  it('holds no names, phone numbers or birth dates', () => {
    state.recordPaymentStatus('s1', 'PAID');
    for (const format of ['markdown', 'csv'] as const) {
      const text = report(deps(), 'Nov', format);
      for (const secret of ['Person', '254712345678', '0712', '1990-04-12', 'call me']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('refuses a batch that does not exist', () => {
    expect(() => report(deps(), 'Nope')).toThrow(/no batch named "Nope"/);
  });

  it('refuses a rejection code it does not know', () => {
    state.saveBatch(
      { name: 'Odd', createdAt: now, transfers: [], rejections: [{ submissionId: 'x', code: 'weird' }] },
      'h',
    );
    expect(() => report(deps(), 'Odd')).toThrow(ReportError);
  });
});

describe('report checksum and verification', () => {
  it('computes a SHA-256 hex digest and verifies an unchanged file', () => {
    const md = report(deps(), 'Nov');
    const hash = reportChecksum(md);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const file = join(config.out, 'Nov.md');
    writeFileSync(file, md);
    expect(verifyReport(file, hash)).toBe(true);
    expect(verifyReport(file, hash.toUpperCase())).toBe(true);
  });

  it('detects when a report file has been modified', () => {
    const csv = report(deps(), 'Nov', 'csv');
    const hash = reportChecksum(csv);
    const file = join(config.out, 'Nov.csv');
    writeFileSync(file, csv.replace('30.00', '99.00'));
    expect(verifyReport(file, hash)).toBe(false);
  });

  it('refuses a report file that cannot be read', () => {
    expect(() => verifyReport(join(config.out, 'missing.md'), 'a'.repeat(64))).toThrow(ReportError);
  });
});
