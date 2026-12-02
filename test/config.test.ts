import { describe, expect, it } from 'vitest';
import {
  amountConfig,
  ConfigError,
  fieldMapping,
  loadConfig,
  parseConfig,
  validationRules,
} from '../src/config.js';

const sdp = `
sdp:
  baseUrl: http://localhost:8000
  assetId: asset-1
  walletId: wallet-1
  verificationField: DATE_OF_BIRTH
`;

const rest = `
mapping:
  name: head
  phone: contact/phone
  verification: dob
  householdSize: members
defaultCountry: KE
amount:
  rule:
    type: per_household
    base: "10"
    perMember: "5"
  cap: "50"
`;

const kobo = `source:\n  type: kobo\n  server: https://kf.kobotoolbox.org\n  assetUid: abc123\n${sdp}${rest}`;
const csv = `source:\n  type: csv\n  path: ./in.csv\n${sdp}${rest}`;

const env = { SDP_API_KEY: 'sdp-key', KOBO_TOKEN: 'kobo-token' };

describe('parseConfig', () => {
  it('parses a kobo config, merges secrets and fills defaults', () => {
    const cfg = parseConfig(kobo, env);
    expect(cfg.source).toEqual({
      type: 'kobo',
      server: 'https://kf.kobotoolbox.org',
      assetUid: 'abc123',
    });
    expect(cfg.sdp.registrationContactType).toBe('PHONE_NUMBER');
    expect(cfg.sdp.verificationField).toBe('DATE_OF_BIRTH');
    expect(cfg.secrets).toEqual({ sdpApiKey: 'sdp-key', koboToken: 'kobo-token' });
    expect(cfg.state).toBe('harambee.sqlite');
    expect(cfg.out).toBe('harambee-out');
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
    expect(() => parseConfig(kobo, { SDP_API_KEY: '  ', KOBO_TOKEN: 'x' })).toThrow(/SDP_API_KEY/);
  });

  it('reports the path of an invalid field', () => {
    const bad = kobo.replace('DATE_OF_BIRTH', 'FAVOURITE_COLOUR');
    expect(() => parseConfig(bad, env)).toThrow(/sdp\.verificationField/);
  });

  it('rejects unknown keys so typos surface', () => {
    const bad = csv.replace('walletId', 'walletid');
    expect(() => parseConfig(bad, env)).toThrow(ConfigError);
  });

  it('rejects malformed yaml and a non-url base address', () => {
    expect(() => parseConfig('source: [unclosed', env)).toThrow(/not valid yaml/);
    expect(() => parseConfig(csv.replace('http://localhost:8000', 'localhost'), env)).toThrow(
      /sdp\.baseUrl/,
    );
  });
});

describe('cross checks', () => {
  const fails = (yaml: string, pattern: RegExp) => expect(() => parseConfig(yaml, env)).toThrow(pattern);

  it('needs a phone mapping for a phone program and an email mapping for an email program', () => {
    fails(csv.replace('  phone: contact/phone\n', ''), /mapping\.phone: is needed/);
    const email = csv.replace('PHONE_NUMBER', 'EMAIL');
    fails(email.replace('verificationField: DATE_OF_BIRTH', 'registrationContactType: EMAIL'), /mapping\.email/);
  });

  it('needs a verification mapping unless the national id covers it', () => {
    fails(csv.replace('  verification: dob\n', ''), /mapping\.verification: is needed/);

    const byId = csv
      .replace('verificationField: DATE_OF_BIRTH', 'verificationField: NATIONAL_ID_NUMBER')
      .replace('  verification: dob\n', '  nationalId: nid\n');
    expect(() => parseConfig(byId, env)).not.toThrow();
  });

  it('needs a household size when pricing per household', () => {
    fails(csv.replace('  householdSize: members\n', ''), /mapping\.householdSize/);
  });

  it('wants amounts as quoted text', () => {
    fails(csv.replace('base: "10"', 'base: 10'), /base must be quoted text/);
  });

  it('checks the country code', () => {
    fails(csv.replace('defaultCountry: KE', 'defaultCountry: ZZ'), /two letter country code/);
    fails(csv.replace('defaultCountry: KE', 'defaultCountry: ke'), /two letter country code/);
  });
});

describe('options for the core package', () => {
  const cfg = parseConfig(csv, env);

  it('leaves out mapping entries that were not set', () => {
    expect(fieldMapping(cfg)).toEqual({
      name: 'head',
      phone: 'contact/phone',
      verification: 'dob',
      householdSize: 'members',
    });
  });

  it('builds validation rules from the sdp settings', () => {
    expect(validationRules(cfg)).toEqual({
      contact: 'PHONE_NUMBER',
      defaultCountry: 'KE',
      verification: 'DATE_OF_BIRTH',
    });
    const now = new Date('2026-12-01T00:00:00Z');
    expect(validationRules(cfg, now).now).toBe(now);
  });

  it('builds the amount config', () => {
    expect(amountConfig(cfg)).toEqual({
      rule: { type: 'per_household', base: '10', perMember: '5' },
      cap: '50',
    });
    const flat = parseConfig(
      csv.replace(/amount:\n {2}rule:[\s\S]*$/, 'amount:\n  rule:\n    type: flat\n    amount: "25"\n  precision: 0\n'),
      env,
    );
    expect(amountConfig(flat)).toEqual({ rule: { type: 'flat', amount: '25' }, precision: 0 });
  });
});

describe('the example config', () => {
  it('has a demo config for the sample registrations that stays valid', () => {
    const cfg = loadConfig('examples/harambee.demo.yml', { SDP_API_KEY: 'SDP_demo' });
    expect(cfg.source).toEqual({ type: 'csv', path: './examples/registrations.csv' });
    expect(cfg.sdp.baseUrl).toBe('http://localhost:8000');
  });

  it('stays valid', () => {
    const cfg = loadConfig('harambee.example.yml', env);
    expect(cfg.source.type).toBe('kobo');
    expect(cfg.amount.rule.type).toBe('per_household');
    expect(cfg.defaultCountry).toBe('KE');
  });
});
