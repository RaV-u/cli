import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config.js';
import type { State } from '../state.js';

export interface DiscardResult {
  name: string;
  released: number;
}

// throws away a batch that never reached the sdp, with the files written for it,
// so its people can be prepared again after a fix
export function discard(deps: { config: Config; state: State }, name: string): DiscardResult {
  const released = deps.state.discardBatch(name);
  for (const suffix of ['instructions', 'review']) {
    rmSync(join(deps.config.out, `${name}.${suffix}.csv`), { force: true });
  }
  return { name, released };
}
