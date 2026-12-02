import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discard } from '../src/commands/discard.js';
import { prepare } from '../src/commands/prepare.js';
import type { Config } from '../src/config.js';
import { State } from '../src/state.js';
import { listSource, now, person, registrations, testConfig } from './helpers.js';

let out: string;
let state: State;
let config: Config;

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'harambee-discard-'));
  state = State.open(':memory:');
  config = testConfig(out);
});

afterEach(() => {
  state.close();
});

const stage = (list = registrations, name = 'Nov') =>
  prepare({ config, source: listSource(list), state, now }, name);

describe('discard', () => {
  it('frees the people and removes the files', async () => {
    await stage();
    const r = discard({ config, state }, 'Nov');

    expect(r).toEqual({ name: 'Nov', released: 2 });
    expect(state.getBatch('Nov')).toBeUndefined();
    expect(state.stagedIds().size).toBe(0);
    expect(state.stagedKeys().size).toBe(0);
    expect(existsSync(join(out, 'Nov.instructions.csv'))).toBe(false);
    expect(existsSync(join(out, 'Nov.review.csv'))).toBe(false);
  });

  it('lets the same batch be prepared again', async () => {
    await stage();
    discard({ config, state }, 'Nov');
    const again = await stage();
    expect(again).toMatchObject({ staged: 2, total: '55.00' });
  });

  it('leaves other batches alone', async () => {
    await stage();
    await stage([...registrations, person('s6', 6, '0712 345 680', '1')], 'Dec');
    discard({ config, state }, 'Dec');
    expect(state.getBatch('Nov')).toBeDefined();
    expect(state.stagedIds()).toEqual(new Set(['s1', 's4']));
    expect(existsSync(join(out, 'Nov.instructions.csv'))).toBe(true);
  });

  it('refuses a batch that does not exist', () => {
    expect(() => discard({ config, state }, 'Nope')).toThrow(/no batch named "Nope"/);
  });

  it('refuses a batch the sdp already has, and keeps its files', async () => {
    await stage();
    state.markCreated('Nov', 'd-1');
    expect(() => discard({ config, state }, 'Nov')).toThrow(/cannot be discarded here/);
    expect(existsSync(join(out, 'Nov.instructions.csv'))).toBe(true);
    expect(state.stagedIds().size).toBe(2);
  });
});
