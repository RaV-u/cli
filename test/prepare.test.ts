import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SubmissionSource } from '@harambee-aid/connectors';
import type { Submission } from '@harambee-aid/core';
import { parse } from 'csv-parse/sync';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepare, PrepareError } from '../src/commands/prepare.js';
import { parseConfig, type Config } from '../src/config.js';
import { State } from '../src/state.js';

const now = new Date('2026-12-01T10:00:00Z');

function listSource(list: Submission[]): SubmissionSource {
  return {
    async *read() {
      for (const s of list) yield s;
    },
  };
}

function sub(id: string, minute: number, fields: Record<string, unknown>): Submission {
  return { id, submittedAt: new Date(Date.UTC(2026, 10, 2, 8, minute)), fields };
}

const person = (id: string, minute: number, phone: string, members: string, dob = '1990-04-12') =>
  sub(id, minute, { name: `Person ${id}`, phone, dob, members });

let out: string;
let state: State;
let config: Config;

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'harambee-prepare-'));
  state = State.open(':memory:');
  config = parseConfig(
    `
source: { type: csv, path: ./unused.csv }
sdp:
  baseUrl: http://localhost:8000
  assetId: a1
  walletId: w1
  verificationField: DATE_OF_BIRTH
mapping: { name: name, phone: phone, verification: dob, householdSize: members }
defaultCountry: KE
amount: { rule: { type: per_household, base: "10", perMember: "5" } }
out: ${JSON.stringify(out)}
`,
    { SDP_API_KEY: 'k' },
  );
});

afterEach(() => {
  state.close();
});

const first = [
  person('s1', 1, '0712 345 678', '4'),
  person('s2', 2, '+254712345678', '4'),
  person('s3', 3, 'call me', '2'),
  person('s4', 4, '0712 345 679', '3', '1988-07-21'),
];

const run = (list: Submission[], name: string) =>
  prepare({ config, source: listSource(list), state, now }, name);

describe('prepare', () => {
  it('stages the valid people and says why it left the others out', async () => {
    const r = await run(first, 'Nov');
    expect(r).toMatchObject({ read: 4, alreadyStaged: 0, staged: 2, total: '55.00' });
    expect(r.rejected).toEqual({ invalid_phone: 1, duplicate: 1 });
  });

  it('writes the instruction file for the SDP with owner-only access', async () => {
    const r = await run(first, 'Nov');
    expect(readFileSync(r.instructionsPath, 'utf8')).toBe(
      'phone,id,amount,verification,paymentID\n' +
        '+254712345678,s1,30.00,1990-04-12,s1\n' +
        '+254712345679,s4,25.00,1988-07-21,s4\n',
    );
    expect(statSync(r.instructionsPath).mode & 0o777).toBe(0o600);
  });

  it('writes a review file with no personal data in it', async () => {
    const r = await run(first, 'Nov');
    const review = readFileSync(r.reviewPath, 'utf8');
    const rows = parse(review, { columns: true }) as Record<string, string>[];
    expect(rows.map((x) => `${x['submission_id']}:${x['status']}`)).toEqual([
      's1:staged',
      's4:staged',
      's2:rejected',
      's3:rejected',
    ]);
    for (const secret of ['254712345678', 'Person', '1990-04-12']) {
      expect(review).not.toContain(secret);
    }
  });

  it('records the batch, its people and a hash of the file in the ledger', async () => {
    const r = await run(first, 'Nov');
    expect(state.getBatch('Nov')).toMatchObject({ name: 'Nov', disbursementId: null });
    expect(state.getBatch('Nov')?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(state.transfersOf('Nov').map((t) => t.submissionId)).toEqual(['s1', 's4']);
    expect(state.rejectionsOf('Nov').map((x) => x.submissionId)).toEqual(['s2', 's3']);
    expect(r.name).toBe('Nov');
  });

  it('never stages the same submission twice', async () => {
    await run(first, 'Nov');
    const again = await run([...first, person('s6', 6, '0712 345 680', '1')], 'Dec');
    expect(again).toMatchObject({ read: 5, alreadyStaged: 2, staged: 1, total: '15.00' });
  });

  it('does not pay someone twice who registered again under a new submission', async () => {
    await run(first, 'Nov');
    const later = [
      ...first,
      person('s5', 5, '0712345678', '4'),
      person('s6', 6, '0712 345 680', '1'),
    ];
    const r = await run(later, 'Dec');
    expect(r.staged).toBe(1);
    const rows = parse(readFileSync(r.reviewPath, 'utf8'), { columns: true }) as Record<string, string>[];
    const s5 = rows.find((x) => x['submission_id'] === 's5');
    expect(s5).toMatchObject({ status: 'rejected', reason: 'duplicate', detail: 'already staged in batch "Nov"' });
  });

  it('catches the same national id behind a new phone', async () => {
    const withId = (id: string, minute: number, phone: string) =>
      sub(id, minute, { name: id, phone, dob: '1990-04-12', members: '2', nid: 'A1234567' });
    config = parseConfig(
      `
source: { type: csv, path: ./unused.csv }
sdp: { baseUrl: "http://localhost:8000", assetId: a1, walletId: w1 }
mapping: { phone: phone, nationalId: nid, householdSize: members }
defaultCountry: KE
amount: { rule: { type: flat, amount: "10" } }
out: ${JSON.stringify(out)}
`,
      { SDP_API_KEY: 'k' },
    );
    await run([withId('a', 1, '0712 345 678')], 'Nov');
    await expect(run([withId('b', 2, '0712 345 679')], 'Dec')).rejects.toThrow(/nothing to stage/);
  });
});

describe('prepare refuses', () => {
  it('a batch name that is taken, before touching any file', async () => {
    await run(first, 'Nov');
    await expect(run(first, 'Nov')).rejects.toThrow(/already exists/);
  });

  it('a name that is not safe as a file name', async () => {
    for (const bad of ['../evil', 'a/b', '', ' x', 'x'.repeat(65)]) {
      await expect(run(first, bad)).rejects.toThrow(PrepareError);
    }
  });

  it('to create an empty batch, and leaves nothing behind', async () => {
    await expect(run([person('s3', 3, 'call me', '2')], 'Empty')).rejects.toThrow(/nothing to stage/);
    expect(state.getBatch('Empty')).toBeUndefined();
    expect(existsSync(join(out, 'Empty.instructions.csv'))).toBe(false);
    await expect(run([], 'Nothing')).rejects.toThrow(/nothing to stage/);
  });
});
