import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { State, StateError } from '../src/state.js';

let state: State;

beforeEach(() => {
  state = State.open(':memory:');
});

afterEach(() => {
  state.close();
});

const when = new Date('2026-12-01T10:00:00Z');

const batch = (name: string, ids: string[], rejected: string[] = []) => ({
  name,
  createdAt: when,
  transfers: ids.map((submissionId) => ({ submissionId, amount: '10.00' })),
  rejections: rejected.map((submissionId) => ({ submissionId, code: 'duplicate', detail: 'same phone as 1' })),
});

describe('saveBatch', () => {
  it('stores the batch, its transfers and its rejections', () => {
    state.saveBatch(batch('Nov', ['1', '2'], ['3']), 'hash1');

    expect(state.getBatch('Nov')).toMatchObject({
      name: 'Nov',
      createdAt: '2026-12-01T10:00:00.000Z',
      contentHash: 'hash1',
      disbursementId: null,
      pushedAt: null,
    });
    expect(state.transfersOf('Nov')).toEqual([
      { submissionId: '1', batchId: 1, amount: '10.00', paymentStatus: null },
      { submissionId: '2', batchId: 1, amount: '10.00', paymentStatus: null },
    ]);
    expect(state.rejectionsOf('Nov')).toEqual([
      { submissionId: '3', code: 'duplicate', detail: 'same phone as 1' },
    ]);
    expect(state.stagedIds()).toEqual(new Set(['1', '2']));
  });

  it('leaves out a rejection detail that was never given', () => {
    state.saveBatch(
      { ...batch('Nov', []), rejections: [{ submissionId: '9', code: 'invalid_phone' }] },
      'h',
    );
    expect(state.rejectionsOf('Nov')).toEqual([{ submissionId: '9', code: 'invalid_phone' }]);
  });

  it('refuses a batch name that is taken, and changes nothing', () => {
    state.saveBatch(batch('Nov', ['1']), 'h');
    expect(() => state.saveBatch(batch('Nov', ['2']), 'h')).toThrow(/already exists/);
    expect(state.stagedIds()).toEqual(new Set(['1']));
  });

  it('refuses anyone already staged in an earlier batch, and changes nothing', () => {
    state.saveBatch(batch('Nov', ['1', '2']), 'h');
    expect(() => state.saveBatch(batch('Dec', ['3', '2']), 'h')).toThrow(StateError);
    expect(state.getBatch('Dec')).toBeUndefined();
    expect(state.stagedIds()).toEqual(new Set(['1', '2']));
    expect(state.transfersOf('Dec')).toEqual([]);
  });

  it('lets a rejected submission be staged later, once its data is fixed', () => {
    state.saveBatch(batch('Nov', ['1'], ['2']), 'h');
    state.saveBatch(batch('Dec', ['2']), 'h');
    expect(state.stagedIds()).toEqual(new Set(['1', '2']));
  });

  it('lists batches in the order they were made', () => {
    state.saveBatch(batch('Nov', ['1']), 'h');
    state.saveBatch(batch('Dec', ['2']), 'h');
    expect(state.listBatches().map((b) => b.name)).toEqual(['Nov', 'Dec']);
  });
});

describe('markPushed', () => {
  it('records the disbursement once', () => {
    state.saveBatch(batch('Nov', ['1']), 'h');
    state.markPushed('Nov', 'd-1', new Date('2026-12-02T09:00:00Z'));
    expect(state.getBatch('Nov')).toMatchObject({
      disbursementId: 'd-1',
      pushedAt: '2026-12-02T09:00:00.000Z',
    });
  });

  it('refuses a second push of the same batch', () => {
    state.saveBatch(batch('Nov', ['1']), 'h');
    state.markPushed('Nov', 'd-1');
    expect(() => state.markPushed('Nov', 'd-2')).toThrow(/already pushed/);
    expect(state.getBatch('Nov')?.disbursementId).toBe('d-1');
  });

  it('refuses a batch that does not exist', () => {
    expect(() => state.markPushed('Nope', 'd-1')).toThrow(/no batch named "Nope"/);
  });
});

describe('recordPaymentStatus', () => {
  it('updates a staged submission', () => {
    state.saveBatch(batch('Nov', ['1', '2']), 'h');
    state.recordPaymentStatus('1', 'SUCCESS');
    expect(state.transfersOf('Nov').map((t) => t.paymentStatus)).toEqual(['SUCCESS', null]);
  });

  it('refuses a submission that was never staged', () => {
    expect(() => state.recordPaymentStatus('404', 'SUCCESS')).toThrow(/never staged/);
  });
});

describe('file access', () => {
  it('keeps the state file private to its owner', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'harambee-state-')), 'state.sqlite');
    State.open(path).close();
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});

describe('persistence', () => {
  it('keeps everything across a restart', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'harambee-state-')), 'state.sqlite');

    const first = State.open(path);
    first.saveBatch(batch('Nov', ['1', '2']), 'h');
    first.markPushed('Nov', 'd-1');
    first.recordPaymentStatus('1', 'SUCCESS');
    first.close();

    const second = State.open(path);
    expect(second.getBatch('Nov')?.disbursementId).toBe('d-1');
    expect(second.transfersOf('Nov').map((t) => t.paymentStatus)).toEqual(['SUCCESS', null]);
    expect(() => second.markPushed('Nov', 'd-2')).toThrow(/already pushed/);
    expect(() => second.saveBatch(batch('Dec', ['2']), 'h')).toThrow(StateError);
    second.close();
  });
});

describe('stagedKeys', () => {
  it('maps every stored key to the batch it was staged in', () => {
    state.saveBatch(
      {
        ...batch('Nov', []),
        transfers: [
          { submissionId: '1', amount: '10.00', contactKey: 'c1', idKey: 'i1' },
          { submissionId: '2', amount: '10.00', contactKey: 'c2' },
          { submissionId: '3', amount: '10.00' },
        ],
      },
      'h',
    );
    state.saveBatch(
      { ...batch('Dec', []), transfers: [{ submissionId: '4', amount: '5.00', contactKey: 'c4' }] },
      'h',
    );
    expect(state.stagedKeys()).toEqual(
      new Map([
        ['c1', 'Nov'],
        ['i1', 'Nov'],
        ['c2', 'Nov'],
        ['c4', 'Dec'],
      ]),
    );
  });

  it('is empty before anything is staged', () => {
    expect(state.stagedKeys().size).toBe(0);
  });
});
