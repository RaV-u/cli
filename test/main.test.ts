import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/main.js';

let dir: string;
let configPath: string;
let outLines: string[];
let errLines: string[];

const io = {
  out: (line: string) => outLines.push(line),
  err: (line: string) => errLines.push(line),
};

const env = { SDP_API_KEY: 'SDP_test' };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'harambee-cli-'));
  outLines = [];
  errLines = [];

  writeFileSync(
    join(dir, 'registrations.csv'),
    '_id,_submission_time,name,phone,dob,members\n' +
      '1,2026-11-02T08:30:00,Amina,0712 345 678,1990-04-12,4\n' +
      '2,2026-11-02T09:10:00,Amina again,+254712345678,1990-04-12,4\n' +
      '3,2026-11-02T09:40:00,Brian,call me,1985-01-30,2\n' +
      '4,2026-11-02T10:05:00,Chidi,0712 345 679,1988-07-21,3\n',
  );

  configPath = join(dir, 'harambee.yml');
  writeFileSync(
    configPath,
    `
source: { type: csv, path: ${JSON.stringify(join(dir, 'registrations.csv'))} }
sdp:
  baseUrl: http://localhost:8000
  assetId: a1
  walletId: w1
  verificationField: DATE_OF_BIRTH
mapping: { name: name, phone: phone, verification: dob, householdSize: members }
defaultCountry: KE
amount: { rule: { type: per_household, base: "10", perMember: "5" } }
state: ${JSON.stringify(join(dir, 'state.sqlite'))}
out: ${JSON.stringify(join(dir, 'out'))}
`,
  );
});

const cli = (...args: string[]) => run(['node', 'harambee', '--config', configPath, ...args], io, env);

describe('harambee prepare', () => {
  it('reads the registrations and reports what it staged', async () => {
    expect(await cli('prepare', '--name', 'Nov')).toBe(0);
    expect(outLines).toEqual([
      'Read 4 submissions, 0 already staged in earlier batches.',
      'Staged 2 transfers totalling 55.00.',
      'Rejected 2: invalid_phone 1, duplicate 1.',
      `Instructions: ${join(dir, 'out', 'Nov.instructions.csv')}`,
      `Review: ${join(dir, 'out', 'Nov.review.csv')}`,
    ]);
    expect(errLines).toEqual([]);
    expect(existsSync(join(dir, 'state.sqlite'))).toBe(true);
  });

  it('remembers what it staged between runs', async () => {
    await cli('prepare', '--name', 'Nov');
    outLines = [];
    expect(await cli('prepare', '--name', 'Dec')).toBe(1);
    expect(errLines[0]).toMatch(/^error: nothing to stage/);
  });

  it('will not reuse a batch name', async () => {
    await cli('prepare', '--name', 'Nov');
    errLines = [];
    expect(await cli('prepare', '--name', 'Nov')).toBe(1);
    expect(errLines).toEqual(['error: a batch named "Nov" already exists']);
  });
});

describe('errors and help', () => {
  it('names a config file it cannot read', async () => {
    const code = await run(['node', 'harambee', '--config', join(dir, 'nope.yml'), 'prepare', '-n', 'x'], io, env);
    expect(code).toBe(1);
    expect(errLines[0]).toMatch(/^error: cannot read config/);
  });

  it('names a missing environment variable', async () => {
    const code = await run(['node', 'harambee', '--config', configPath, 'prepare', '-n', 'x'], io, {});
    expect(code).toBe(1);
    expect(errLines).toEqual(['error: missing environment variables: SDP_API_KEY']);
  });

  it('asks for a batch name', async () => {
    expect(await cli('prepare')).toBe(1);
    expect(errLines.join('\n')).toMatch(/required option '-n, --name <name>'/);
  });

  it('rejects an unknown command', async () => {
    expect(await cli('zip')).toBe(1);
    expect(errLines.join('\n')).toMatch(/unknown command 'zip'/);
  });

  it('prints help and exits cleanly', async () => {
    expect(await cli('--help')).toBe(0);
    expect(outLines.join('\n')).toMatch(/prepare/);
  });
});
