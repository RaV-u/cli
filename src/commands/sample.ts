import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sampleIds } from '@harambee-aid/core';
import type { Config } from '../config.js';
import type { State } from '../state.js';

export class SampleError extends Error {
  override name = 'SampleError';
}

export interface SampleOptions {
  seed: string;
  size?: number;
  percent?: number;
}

export interface SampleResult {
  name: string;
  paid: number;
  sampled: number;
  path: string;
}

// picks paid people to check on after the money has moved. the same seed gives the
// same people, so a donor can re-run it. the file lists submission ids only: staff
// look the contacts up in their own records
export function sample(
  deps: { state: State; config: Config },
  name: string,
  opts: SampleOptions,
): SampleResult {
  const { state, config } = deps;
  if (!state.getBatch(name)) throw new SampleError(`no batch named "${name}"`);

  const paid = state.transfersOf(name).filter((t) => t.paymentStatus === 'PAID');
  if (paid.length === 0) {
    throw new SampleError(`nobody in "${name}" is marked paid yet. run sync first`);
  }

  let ids: string[];
  try {
    ids = sampleIds(
      paid.map((t) => t.submissionId),
      opts,
    );
  } catch (err) {
    if (err instanceof RangeError) throw new SampleError(err.message);
    throw err;
  }

  const amount = new Map(paid.map((t) => [t.submissionId, t.amount]));
  const rows = ids.map((id) => `${id},${amount.get(id) ?? ''}`);

  mkdirSync(config.out, { recursive: true });
  const path = join(config.out, `${name}.sample.csv`);
  writeFileSync(path, `${['submission_id,amount', ...rows].join('\n')}\n`);
  return { name, paid: paid.length, sampled: ids.length, path };
}
