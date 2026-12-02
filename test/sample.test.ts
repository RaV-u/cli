import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepare } from '../src/commands/prepare.js';
import { sample, SampleError } from '../src/commands/sample.js';
import type { Config } from '../src/config.js';
import { State } from '../src/state.js';
import { crowd, listSource, now, registrations, testConfig } from './helpers.js';

let state: State;
let config: Config;
let out: string;

// twenty people staged, the first fifteen of them paid
beforeEach(async () => {
  out = mkdtempSync(join(tmpdir(), 'harambee-sample-'));
  state = State.open(':memory:');
  config = testConfig(out);
  await prepare({ config, source: listSource(crowd(20)), state, now }, 'Nov');
  state.transfersOf('Nov').forEach((t, i) => {
    state.recordPaymentStatus(t.submissionId, i < 15 ? 'PAID' : 'PENDING');
  });
});

afterEach(() => {
  state.close();
});

const pick = (opts: { seed: string; size?: number; percent?: number }, name = 'Nov') =>
  sample({ state, config }, name, opts);

const ids = (path: string): string[] =>
  readFileSync(path, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[0] as string);

describe('sample', () => {
  it('draws only from people who were paid', () => {
    const r = pick({ seed: 'x', size: 8 });
    expect(r).toMatchObject({ name: 'Nov', paid: 15, sampled: 8 });
    const paid = new Set(Array.from({ length: 15 }, (_, i) => `p${i + 1}`));
    expect(ids(r.path).every((id) => paid.has(id))).toBe(true);
    expect(new Set(ids(r.path)).size).toBe(8);
  });

  it('writes submission ids and amounts under a header, and no contacts', () => {
    const r = pick({ seed: 'x', size: 3 });
    const lines = readFileSync(r.path, 'utf8').trim().split('\n');
    expect(lines[0]).toBe('submission_id,amount');
    expect(lines.slice(1).every((l) => /^p\d+,20\.00$/.test(l))).toBe(true);
    expect(readFileSync(r.path, 'utf8')).not.toContain('07');
    expect(r.path).toBe(join(out, 'Nov.sample.csv'));
  });

  it('gives the same people for the same seed and different people for another', () => {
    const a = ids(pick({ seed: 'dec-5', size: 6 }).path);
    const again = ids(pick({ seed: 'dec-5', size: 6 }).path);
    expect(again).toEqual(a);

    const others = ['a', 'b', 'c', 'd', 'e'].map((seed) => ids(pick({ seed, size: 6 }).path).join(','));
    expect(new Set(others).size).toBeGreaterThan(1);
  });

  it('takes a percentage, rounded up', () => {
    expect(pick({ seed: 'x', percent: 10 }).sampled).toBe(2);
    expect(pick({ seed: 'x', percent: 100 }).sampled).toBe(15);
  });

  it('takes everyone when asked for more than there are', () => {
    expect(pick({ seed: 'x', size: 99 }).sampled).toBe(15);
  });
});

describe('sample refuses', () => {
  it('a batch that does not exist', () => {
    expect(() => pick({ seed: 'x', size: 1 }, 'Nope')).toThrow(/no batch named "Nope"/);
  });

  it('a batch where nobody is paid yet, and writes nothing', async () => {
    await prepare({ config, source: listSource(registrations), state, now }, 'Fresh');
    expect(() => pick({ seed: 'x', size: 1 }, 'Fresh')).toThrow(/run sync first/);
    expect(existsSync(join(out, 'Fresh.sample.csv'))).toBe(false);
  });

  it('unclear or bad sizes', () => {
    expect(() => pick({ seed: 'x' })).toThrow(SampleError);
    expect(() => pick({ seed: 'x', size: 1, percent: 10 })).toThrow(/either size or percent/);
    expect(() => pick({ seed: 'x', size: -1 })).toThrow(SampleError);
    expect(() => pick({ seed: 'x', percent: 0 })).toThrow(SampleError);
  });
});
