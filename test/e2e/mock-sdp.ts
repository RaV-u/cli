import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';

export interface SdpJson {
  data?: unknown;
  [key: string]: unknown;
}

export interface MockSdp {
  url: string;
  apiKey: string;
  // plays the person in the sdp who approves and the network that settles
  request(method: string, path: string, body?: unknown): Promise<{ status: number; json: SdpJson }>;
  stop(): Promise<void>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

// starts a built copy of the mock sdp on a free local port. the child is ours,
// so stopping it only ever touches the process this function started
export async function startMockSdp(dir: string, apiKey = 'SDP_e2e_key'): Promise<MockSdp> {
  const entry = join(dir, 'dist', 'main.js');
  if (!existsSync(entry)) {
    throw new Error(`no built mock sdp at ${entry}. run "pnpm build" in ${dir} first`);
  }

  const port = await freePort();
  const child = spawn(process.execPath, [entry], {
    env: { ...process.env, PORT: String(port), MOCK_SDP_API_KEY: apiKey },
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the mock sdp did not start in time')), 10_000);
    child.once('error', reject);
    child.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    apiKey,
    async request(method, path, body) {
      const res = await fetch(url + path, {
        method,
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, json: (await res.json()) as SdpJson };
    },
    stop() {
      return new Promise((resolve) => {
        child.once('exit', () => resolve());
        child.kill();
      });
    },
  };
}
