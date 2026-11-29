import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';

const kobo = `
source:
  type: kobo
  server: https://kf.kobotoolbox.org
  assetUid: abc123
sdp:
  baseUrl: http://localhost:8000
  assetId: asset-1
  walletId: wallet-1
  verificationField: DATE_OF_BIRTH
`;

const csv = `
source:
  type: csv
  path: ./in.csv
sdp:
  baseUrl: http://localhost:8000
  assetId: asset-1
  walletId: wallet-1
`;

const env = { SDP_API_KEY: 'sdp-key', KOBO_TOKEN: 'kobo-token' };

describe('parseConfig', () => {
  it('parses a kobo config and merges secrets', () => {
    const cfg = parseConfig(kobo, env);
    expect(cfg.source).toEqual({
      type: 'kobo',
      server: 'https://kf.kobotoolbox.org',
      assetUid: 'abc123',
    });
    expect(cfg.sdp.registrationContactType).toBe('PHONE_NUMBER');
    expect(cfg.sdp.verificationField).toBe('DATE_OF_BIRTH');
    expect(cfg.secrets).toEqual({ sdpApiKey: 'sdp-key', koboToken: 'kobo-token' });
  });

  it('does not need a kobo token for a csv source', () => {
    const cfg = parseConfig(csv, { SDP_API_KEY: 'sdp-key' });
    expect(cfg.source.type).toBe('csv');
    expect(cfg.secrets.koboToken).toBeUndefined();
  });

  it('accepts csv idColumn and delimiter', () => {
    const withOpts = csv.replace('path: ./in.csv', 'path: ./in.csv\n  idColumn: uuid\n  delimiter: ";"');
    const cfg = parseConfig(withOpts, { SDP_API_KEY: 'sdp-key' });
    expect(cfg.source).toMatchObject({ type: 'csv', idColumn: 'uuid', delimiter: ';' });
  });

  it('names every missing environment variable without echoing values', () => {
    expect(() => parseConfig(kobo, {})).toThrow(/SDP_API_KEY, KOBO_TOKEN/);
    expect(() => parseConfig(kobo, { SDP_API_KEY: '  ', KOBO_TOKEN: 'x' })).toThrow(
      /SDP_API_KEY/,
    );
  });

  it('reports the path of an invalid field', () => {
    const bad = kobo.replace('DATE_OF_BIRTH', 'FAVOURITE_COLOUR');
    expect(() => parseConfig(bad, env)).toThrow(/sdp\.verificationField/);
  });

  it('rejects unknown keys so typos surface', () => {
    const bad = csv.replace('walletId', 'walletid');
    expect(() => parseConfig(bad, env)).toThrow(ConfigError);
  });

  it('rejects malformed yaml', () => {
    expect(() => parseConfig('source: [unclosed', env)).toThrow(/not valid yaml/);
  });

  it('rejects a non-url base address', () => {
    const bad = csv.replace('http://localhost:8000', 'localhost');
    expect(() => parseConfig(bad, env)).toThrow(/sdp\.baseUrl/);
  });
});
