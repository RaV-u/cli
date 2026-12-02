import type { SubmissionSource } from '@harambee-aid/connectors';
import type { Submission } from '@harambee-aid/core';
import { parseConfig, type Config } from '../src/config.js';

export const now = new Date('2026-12-01T10:00:00Z');

export function listSource(list: Submission[]): SubmissionSource {
  return {
    async *read() {
      for (const s of list) yield s;
    },
  };
}

export function sub(id: string, minute: number, fields: Record<string, unknown>): Submission {
  return { id, submittedAt: new Date(Date.UTC(2026, 10, 2, 8, minute)), fields };
}

export const person = (
  id: string,
  minute: number,
  phone: string,
  members: string,
  dob = '1990-04-12',
): Submission => sub(id, minute, { name: `Person ${id}`, phone, dob, members });

// four registrations: two people who get paid, a repeat and a bad phone number
export const registrations = [
  person('s1', 1, '0712 345 678', '4'),
  person('s2', 2, '+254712345678', '4'),
  person('s3', 3, 'call me', '2'),
  person('s4', 4, '0712 345 679', '3', '1988-07-21'),
];

export function testConfig(out: string): Config {
  return parseConfig(
    `
source: { type: csv, path: ./unused.csv }
sdp:
  baseUrl: http://localhost:8000
  assetId: a1
  walletId: w1
  verificationField: DATE_OF_BIRTH
mapping: { name: name, phone: phone, verification: dob, householdSize: members }
defaultCountry: KE
amount: { rule: { type: per_household, base: "10", perMember: "5" } }
out: ${JSON.stringify(out)}
`,
    { SDP_API_KEY: 'k' },
  );
}

// n distinct people who all pass checks, each worth 20.00 under the test config
export const crowd = (n: number): Submission[] =>
  Array.from({ length: n }, (_, i) => person(`p${i + 1}`, i + 1, `07${12000000 + i}`, '2'));
