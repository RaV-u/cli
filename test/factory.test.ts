import { CsvSource, KoboSource, SourceError } from '@harambee-aid/connectors';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { createSource } from '../src/factory.js';

const sdp = `
sdp:
  baseUrl: http://localhost:8000
  assetId: asset-1
  walletId: wallet-1
mapping:
  phone: phone
amount:
  rule:
    type: flat
    amount: "25"
`;

const kobo = `source:\n  type: kobo\n  server: https://kf.kobotoolbox.org\n  assetUid: abc\n${sdp}`;
const csv = `source:\n  type: csv\n  path: ./in.csv\n${sdp}`;

describe('createSource', () => {
  it('builds a kobo source from a kobo config', () => {
    const cfg = parseConfig(kobo, { SDP_API_KEY: 'k', KOBO_TOKEN: 't' });
    expect(createSource(cfg)).toBeInstanceOf(KoboSource);
  });

  it('builds a csv source from a csv config', () => {
    const cfg = parseConfig(csv, { SDP_API_KEY: 'k' });
    expect(createSource(cfg)).toBeInstanceOf(CsvSource);
  });

  it('passes the csv id column and delimiter through', async () => {
    const withOpts = csv.replace('path: ./in.csv', 'path: ./missing.csv\n  idColumn: uuid\n  delimiter: ";"');
    const cfg = parseConfig(withOpts, { SDP_API_KEY: 'k' });
    expect(cfg.source).toMatchObject({ idColumn: 'uuid', delimiter: ';' });
    expect(createSource(cfg)).toBeInstanceOf(CsvSource);
  });

  it('refuses a kobo source without a token', () => {
    const cfg = parseConfig(kobo, { SDP_API_KEY: 'k', KOBO_TOKEN: 't' });
    expect(() => createSource({ ...cfg, secrets: { sdpApiKey: 'k' } })).toThrow(SourceError);
  });
});
